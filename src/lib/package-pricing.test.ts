import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest';
import { videoSpecificationAllowed } from './package-terms';
import { formatMoney } from './finance';

const userId = '11111111-1111-4111-8111-111111111111';
const legacyId = '22222222-2222-4222-8222-222222222222';
const packages = [
  ['campaign_starter_2026', 'Campaign Starter', 10000, 5, 10, 0],
  ['starter_2026', 'Starter', 35000, 30, 50, 0],
  ['growth_2026', 'Growth', 75000, 50, 75, 5],
  ['business_2026', 'Business', 100000, 75, 100, 10],
  ['business_plus_2026', 'Business Plus', 200000, 150, 200, 20],
] as const;
let db: PGlite;
let historical: unknown;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema private; create schema auth;
    create function auth.uid() returns uuid language sql as $$select null::uuid$$;
    create table subscription_plans (
      id uuid primary key default gen_random_uuid(),code text unique,name text,description text,
      price_minor bigint,currency text,currency_precision int,billing_period text,included_credits int,
      entitlements jsonb, image_commitment_min int,image_commitment_max int,video_commitment_min int,
      video_commitment_max int,active boolean,sort_order int,updated_at timestamptz default now());
    create table subscriptions (id uuid primary key default gen_random_uuid(),user_id uuid,plan_id uuid,
      status text,current_period_start timestamptz,current_period_end timestamptz,plan_snapshot jsonb);
    create table image_generation_jobs(id uuid primary key default gen_random_uuid(),user_id uuid,business_id uuid,
      status text,created_at timestamptz default now());
    create table video_generation_jobs(id uuid primary key default gen_random_uuid(),user_id uuid,business_id uuid,
      status text,created_at timestamptz default now(),duration_seconds int,resolution text,generate_audio boolean);
    insert into subscription_plans(id,code,name,price_minor,currency,included_credits,entitlements,active)
      values('${legacyId}','starter','Previous agreement',100,'USD',300,'{"shared_intelligence":true}',true);
    insert into subscriptions(user_id,plan_id,status,current_period_start,current_period_end,plan_snapshot)
      values('${userId}','${legacyId}','active',now()-interval '1 day',now()+interval '29 days',
      '{"price_minor":100,"currency":"USD","entitlements":{"custom_feature":true},"image_commitment_max":15}');
    create table payment_intents(id int,amount_minor bigint,status text,plan_snapshot jsonb);
    insert into payment_intents values(1,100,'succeeded','{"name":"Previous agreement"}');
  `);
  historical = (await db.query('select * from subscriptions')).rows;
  await db.exec(readFileSync('db/migrations/0069_official_monthly_packages.sql','utf8'));
}, 30000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => { await db.exec('truncate image_generation_jobs,video_generation_jobs;'); });

async function subscribe(code: string) {
  await db.query(`update subscriptions set plan_id=(select id from subscription_plans where code=$1),
    plan_snapshot=(select to_jsonb(p) from subscription_plans p where code=$1) where user_id=$2`,[code,userId]);
}
async function image(status = 'submitting') {
  return db.query(`insert into image_generation_jobs(user_id,business_id,status) values($1,gen_random_uuid(),$2)`,[userId,status]);
}
async function video(duration = 10, resolution = '1080p', sound = true) {
  return db.query(`insert into video_generation_jobs(user_id,business_id,status,duration_seconds,resolution,generate_audio)
    values($1,gen_random_uuid(),'submitting',$2,$3,$4)`,[userId,duration,resolution,sound]);
}

describe('official database-backed packages', () => {
  it('preserves historical subscriptions and payment records',async () => {
    expect((await db.query('select * from subscriptions')).rows).toEqual(historical);
    expect((await db.query('select amount_minor,status,plan_snapshot from payment_intents')).rows)
      .toEqual([{amount_minor:100,status:'succeeded',plan_snapshot:{name:'Previous agreement'}}]);
  });
  it('retires previous offers only from new sales',async () => {
    expect((await db.query('select code from subscription_plans where active order by sort_order')).rows.map(r=>r['code']))
      .toEqual(packages.map(p=>p[0]));
  });
  for (const [code,name,price,min,max,videos] of packages) {
    it(`${name} has the official RWF monthly price and production capacity`,async () => {
      const result = await db.query('select name,price_minor,currency,currency_precision,billing_period,image_commitment_min,image_commitment_max,video_commitment_max from subscription_plans where code=$1',[code]);
      expect(result.rows[0]).toEqual({name,price_minor:price,currency:'RWF',currency_precision:0,billing_period:'monthly',image_commitment_min:min,image_commitment_max:max,video_commitment_max:videos});
    });
    it(`${name} enforces ${max} images across businesses`,async () => {
      await subscribe(code);
      for(let i=0;i<max;i++) await image();
      await expect(image()).rejects.toThrow('allowance reached');
      expect((await db.query('select count(*)::int as total from image_generation_jobs')).rows[0]?.['total']).toBe(max);
    });
    it(`${name} enforces ${videos} included videos`,async () => {
      await subscribe(code);
      for(let i=0;i<videos;i++) await video();
      await expect(video()).rejects.toThrow('allowance reached');
    });
  }
  it('Campaign Starter includes exactly one connected account',async () => {
    expect((await db.query("select entitlements->'connected_account_allowance' as accounts from subscription_plans where code='campaign_starter_2026'")).rows[0]?.['accounts']).toBe(1);
  });
  it('does not invent new operating-credit budgets',async () => {
    expect((await db.query("select included_credits from subscription_plans where code='starter_2026'")).rows[0]?.['included_credits']).toBe(300);
  });
  it('rejects videos that are not 10 seconds',async () => {await subscribe('growth_2026');await expect(video(5)).rejects.toThrow('duration');});
  it('rejects videos that are not 1080p',async () => {await subscribe('growth_2026');await expect(video(10,'720p')).rejects.toThrow('resolution');});
  it('rejects videos without sound',async () => {await subscribe('growth_2026');await expect(video(10,'1080p',false)).rejects.toThrow('sound');});
  it('failed production releases a slot, but uncertain jobs retain it',async () => {
    await subscribe('campaign_starter_2026');
    for(let i=0;i<10;i++) await image('needs_attention');
    await expect(image()).rejects.toThrow('allowance reached');
    await db.exec("update image_generation_jobs set status='failed' where id=(select id from image_generation_jobs limit 1)");
    await expect(image()).resolves.toBeDefined();
  });
  it('administrator changes govern new purchases without changing paid snapshots',async () => {
    await subscribe('growth_2026');
    await db.exec("update subscription_plans set image_commitment_max=80,price_minor=76000,entitlements=entitlements||'{\"public_visible\":false}'::jsonb where code='growth_2026'");
    expect((await db.query("select price_minor,image_commitment_max,entitlements->'public_visible' as visible from subscription_plans where code='growth_2026'")).rows[0]).toEqual({price_minor:76000,image_commitment_max:80,visible:false});
    expect((await db.query("select plan_snapshot->'image_commitment_max' as capacity from subscriptions")).rows[0]?.['capacity']).toBe(75);
  });
  it('uses exact package video specifications in provider requests',() => {
    const e={video_duration_seconds:10,video_resolution:'1080p',video_sound:true};
    expect(videoSpecificationAllowed(e,10,'1080p',true)).toBe(true);
    expect(videoSpecificationAllowed(e,5,'1080p',true)).toBe(false);
  });
  it('formats RWF prices without treating them as cents',() => {expect(formatMoney(10000,'RWF',0)).toContain('10,000');});
});