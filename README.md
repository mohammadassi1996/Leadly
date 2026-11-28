# Leadly

Finds stores in Beirut, Saida and Tripoli that could use a delivery service, using the Google Places API,
and keeps them in one list where you can call, WhatsApp and track each lead.

- **Leads**: every business found, with search and filters (city, category, status, has phone), call and WhatsApp buttons.
- **Lead page**: Google details plus your own fields: status (New, Unfit, Pending, Accepted, Rejected), contact person,
  confirmed phone, follow-up date, bulky items yes/no, estimated orders per day, notes, and an activity log.
- **Find leads**: start a sweep (category + city + how many new leads), watch it live, and see a coverage checklist per city and category.
  "Export to Excel" is shown but not built yet.

## How a sweep works

1. Each city starts as a grid of 2 km squares (`data/sweep_squares_2km.geojson`: Beirut 28, Saida 11, Tripoli 16).
2. For a city + category, Leadly searches one square at a time with Text Search (New), restricted to that rectangle and to the category's Google type.
3. Google returns at most 60 places per search. A square that returns 60 is split into 4 smaller squares, which go back in the queue.
4. Places are saved by Google place ID, so nothing is stored twice. A later sweep refreshes Google's details but never touches your fields.
5. The sweep stops when it has the number of **new** leads you asked for, when every square is searched, or at the monthly limit.
   The next sweep for the same city + category continues from the next unsearched square.

The browser drives the sweep one square per request, so keep the Find leads tab open while it runs.

## Google call limit

Every Google call is recorded in `api_calls` **before** it is sent. When the month (Pacific time, like Google's billing)
reaches 1,000 calls, Leadly sends no more and the sweep pauses until the 1st. The cap is the `monthly_call_cap` row in `settings`.

## Setup

Environment variables (see `.env.example`):

| Name | What |
| --- | --- |
| `GOOGLE_API_KEY` | Places API (New) key |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key (only used to sign in) |
| `SUPABASE_DB_URL` | Postgres connection string. On Vercel use the pooler's Transaction string (port 6543). |

```bash
npm install
npm run db:migrate   # creates tables and seeds the 22 categories and 55 squares
npm run dev
```

Create your login in Supabase (Authentication → Users → Add user). There is no sign-up page; only users you add can sign in.

All tables have Row Level Security on with no policies, so the anon key cannot read data. The app reads and writes the
database only on the server, after checking the signed-in user.

## Tests

```bash
TEST_DB_URL=postgres://postgres@localhost:5432/leadly_test npm test
```

Runs the sweep engine against a real Postgres and a fake Google server: target and resume, splitting at 60,
no duplicate places, rep fields kept on re-sweep, the hard monthly cap, and Google errors.
