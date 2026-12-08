# Billing and operations design references
- Stripe Dashboard navigation and record drill-down: https://docs.stripe.com/dashboard/basics
- Stripe team roles and restricted actions: https://docs.stripe.com/get-started/account/teams/roles
- Customer billing controls, plans and invoices: https://docs.stripe.com/customer-management
- Internal usage and cost reporting: https://help.openai.com/en/articles/10478918-reviewing-api-usage-and-costs

Decisions: customer billing is a supporting account view, not a replacement growth dashboard. Internal operations lead with exception queues and separate financial liability/revenue views. Drill-down records expose references, status and allocation. Sample roles limit actions and require a confirmation reason. One shared in-memory ledger powers both views. Existing rand pricing remains; the USD minimum is explicitly converted at a fixed, disclosed sample rate. No live provider, authentication, or immutable audit service is implied.
