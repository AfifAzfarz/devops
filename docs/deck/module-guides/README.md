# MyWorkPortal — Module Onboarding Guides

Five PDF guides for systems analysts joining the project. Read them in order the first time;
after that they work as reference.

| # | Guide | Pages | Covers |
|---|---|---|---|
| 01 | [Project Workspace](01-Project-Workspace.pdf) | 20 | The ten project tabs, the scope spine, costing sign-off, the money path, the data model |
| 02 | [Timesheet](02-Timesheet.pdf) | 10 | Logging hours, the approval-rule engine, contribution reporting |
| 03 | [Procurement](03-Procurement.pdf) | 12 | Budget, requisition, tender, orders, goods receipt, payments, status vocabulary |
| 04 | [Helpdesk](04-Helpdesk.pdf) | 10 | Internal queue, the anonymous portal, SLA and reporting |
| 05 | [Approvals](05-Approvals.pdf) | 8 | The shared decision ledger and the rules that route work to it |

**Suggested path.** Start with 01 — it defines the vocabulary the other four use. Then 05,
because it explains how decisions move through every module. Then 02, 03 and 04 in any order
depending on what you are assigned.

Every guide follows the same shape, so you only have to learn the structure once:

1. What the module is for, and the one idea that explains it
2. The screens, with captured figures
3. How it actually works, including the rules and edge cases
4. The data model — what is stored and how tables link
5. Permissions — who can do what
6. Exercises and a glossary

**Two notes on accuracy.**

- Everything here was checked against the running system, its routes and its database schema.
  Where this guide and an older document disagree, the guide is correct.
- The guides deliberately record behaviour that looks like a defect but is by design (for
  example: no hard budget block, no costing approval in the shared inbox), and genuine gaps
  (for example: no screen to create a goods receipt). Both are marked so you do not spend a
  day assuming you are doing it wrong.

Generated November 2026. Regenerate from source if the system changes — these are built from
the code, not hand-maintained.
