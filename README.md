# Client Support Ticket System

A help desk app: customers report problems, agents work on them, and admins
assign the work. Built with React, Node.js, Express and SQL (SQLite).

## What it does

- **Tickets:** create, list, filter by status, priority or assignee, and comment.
- **Status tracking:** open → in progress → resolved → closed, with allowed steps
  only, and a history of who changed what.
- **Roles (RBAC), checked on the server for every request:**

| | Customer | Agent | Admin |
|---|---|---|---|
| Create tickets | yes | – | – |
| See tickets | own only | all | all |
| Comment | own tickets | all | all |
| Change status | – | yes | yes |
| Assign | – | free tickets, to themselves | anyone on staff |
| Change user roles | – | – | yes (API only) |

- **Security:** scrypt password hashes, signed tokens that expire after 8 hours,
  checked input, and bound SQL values.

## Speed: before and after

`npm run bench` sends the same requests over HTTP to four versions of the API and
checks that all four return the same data. Median response time with
20,000 tickets and 49,767 comments (40 requests each, 11th Gen Intel Core i7-1185G7):

| Request | Before | Indexes only | Better queries only | Both | Less time |
|---|---|---|---|---|---|
| List open tickets (agent) | 127 ms | 2.7 ms | 134 ms | 2.1 ms | **98%** |
| List my assigned tickets (agent) | 157 ms | 3.6 ms | 162 ms | 2.7 ms | **98%** |
| List my tickets (customer) | 228 ms | 4.8 ms | 232 ms | 3.3 ms | **99%** |
| Open one ticket (agent) | 12 ms | 1.7 ms | 12 ms | 2.0 ms | **83%** |

- **Before** is a plain first version, kept in `bench/slow-store.js` for comparison:
  no indexes beyond the primary keys and unique email, and extra queries for every row.
- **Indexes did nearly all of the work.** Without them, counting a ticket's comments
  reads the whole comments table. Joining the queries only helped once the indexes
  were there.
- The gain depends on the amount of data. With 2,000 tickets, lists took about
  75-80% less time and opening one ticket about 20% less.
- Requests were sent one at a time on one computer, so this measures response
  time, not how many users it can serve.

## Run it

Needs Node.js 24 or newer.

```
npm install
npm run seed
npm run build
npm start
```

Open http://localhost:3001. The demo accounts are `customer@example.com`,
`agent@example.com` and `admin@example.com`, all with the password
`demo-password`. They are for local use only.

For development, run `npm run dev:api` and `npm run dev:web` in two terminals.
Run the tests with `npm test`. In production, set `JWT_SECRET`.

## API

| Method and path | Who | Does |
|---|---|---|
| POST /api/auth/register, /api/auth/login | anyone | returns a token |
| GET /api/me | signed in | the current user |
| GET /api/tickets?status=&priority=&assigneeId=&page=&limit= | signed in | list tickets |
| POST /api/tickets | customer | create a ticket |
| GET /api/tickets/:id | signed in | ticket, comments and history |
| POST /api/tickets/:id/comments | signed in | add a comment |
| PATCH /api/tickets/:id/status | staff | change status |
| PATCH /api/tickets/:id/assignee | staff | assign or unassign |
| GET /api/staff | staff | people who can be assigned |
| PATCH /api/users/:id/role | admin | change a role |

## Not included

Sign-in attempts are not rate limited, there are no email notifications or file
attachments, and there is no screen for changing roles. Add rate limiting before
putting this on the internet.
