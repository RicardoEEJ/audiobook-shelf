# Sync your shelf between devices (Supabase)

Once this is set up and you are signed in, everything on the shelf (books, notes, status, tier,
score, quiz results, review dates) is saved in your Supabase database a moment after each change,
and is the same at the office, at home and on your phone. The footer line says where your latest
change is saved: "Saved in your Supabase database" when it's in the cloud. Without signing in,
the shelf still works but is saved only in the browser you use.
Everything is done in the browser; you don't need VS Code or any install. It takes about 10 minutes.

How it works: your whole shelf is saved as one row in a Supabase table that only your account can
read or write. Each browser still keeps its own copy, so the page works offline and syncs when it
is back online. Quiz results from different devices are merged one by one, so none are lost.

## 1. Create the Supabase project

1. Open <https://supabase.com/dashboard> and sign in (the **Continue with GitHub** button is easiest).
2. Click **New project**.
3. Name: `audiobook-shelf`. Click **Generate a password** for the database and save it in your
   password manager (the shelf doesn't need it, but Supabase asks for it).
4. Region: the one closest to you. Plan: **Free**. Click **Create new project** and wait a minute
   or two until it says the project is ready.

## 2. Create the table (copy, paste, Run)

1. In the left sidebar click **SQL Editor**, then **New query** (or the **+** button).
2. Paste all of this and click **Run**:

```sql
-- One row per person: the whole shelf (books, quiz results, review dates) as JSON.
create table if not exists public.shelf_state (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null,
  saved_at bigint not null default 0,
  updated_at timestamptz not null default now()
);

-- Row Level Security: each signed-in person can only see and change their own row.
alter table public.shelf_state enable row level security;

create policy "Read my shelf" on public.shelf_state
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Add my shelf" on public.shelf_state
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Update my shelf" on public.shelf_state
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Delete my shelf" on public.shelf_state
  for delete to authenticated using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.shelf_state to authenticated;
```

You should see "Success. No rows returned".

## 3. Allow sign-in links to come back to your shelf

1. Left sidebar: **Authentication** → **URL Configuration**.
2. **Site URL**: `https://ricardoeej.github.io/audiobook-shelf/` → **Save**.
3. **Redirect URLs** → **Add URL** → the same address → **Save**.

(Email sign-in is turned on by default, so there is nothing to change under Providers.)

## 4. Copy the two values the page needs

1. Click the **Connect** button at the top of the project page (or **Project Settings** → **API Keys**).
2. Copy the **Project URL**, which looks like `https://abcdefghijklmnop.supabase.co`.
3. Copy the **Publishable key** (`sb_publishable_...`). On older projects it's called the
   **anon public** key (a long `eyJ...` string). Either works.

   Never copy the **secret** or **service_role** key. That one bypasses the security rules.

The publishable / anon key is designed to be public in web pages: the Row Level Security rules
from step 2 are what keep your data private.

## 5. Put them in the site (on GitHub, no install)

Either paste both values in the project thread and Claude will add them, or:

1. Open <https://github.com/RicardoEEJ/audiobook-shelf/blob/master/supabase-config.js>.
2. Click the pencil icon (**Edit this file**).
3. Paste the URL between the quotes after `url:` and the key between the quotes after `key:`.
4. Click **Commit changes…** → **Commit changes**.

GitHub Pages updates the site within a minute or two.

## 6. Create your account, then sign in on each device

1. Open the shelf and click **Sync: sign in** at the top right of the page.
2. First time only: tap **Create account**, type your email and a password, and tap
   **Create account**. Supabase emails you a confirmation link; open it once (on any device).
3. On every device (office, home, phone): tap **Sign in** and use the same email and password.

Already signed in once with an email link and never set a password? On a device where the shelf
says **Synced**, open the sync panel → **Set or change password**. Or, on the sign-in screen, tap
**Forgot password?**, open the email on any device, and choose a password there.

The first device you sign in on uploads its shelf. Every other device merges what it has with the
cloud copy, then keeps syncing automatically: after each change, when you come back to the tab,
and every few minutes. The footer button shows **Synced**, **Syncing…** or **Offline: saved here,
syncs later**. You stay signed in, so you only type the password once per device.

To skip the confirmation email when creating an account: **Authentication** → **Sign In / Providers**
→ **Email** → turn off **Confirm email** → **Save**.

Supabase's built-in email sender only sends a few emails per hour. If an email doesn't arrive,
wait a bit before asking for another.

## 7. Optional: stop other people from creating accounts

Once all your devices are signed in: **Authentication** → **Sign In / Providers** (or **Settings**)
→ turn off **Allow new users to sign up** → **Save**. Strangers could never see your shelf anyway,
this just keeps your project tidy.

## Backups

Click the sync button in the footer → **Download backup** to save a `.json` file with everything,
and **Load backup file** to restore one (an Undo appears right after). **Copy backup** and
**Restore from a backup** in the footer still work for copy and paste.
