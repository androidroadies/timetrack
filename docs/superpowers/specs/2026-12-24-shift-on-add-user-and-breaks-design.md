# Shift timing in Add user, and Take a break in the desktop app

Approved in conversation on 2026-12-24, with Meeting as a paid break type.

## Intent

- An admin sets a new employee's working hours while adding them, instead of in a second step in Work Schedule.
- An employee can find how to take a break without being told, and each break is recorded under the type they chose.

## Add user (admin website)

- A required **Shift timing** field, shown only when the role is Employee. It starts unselected.
- It lists the active shifts with their hours: `Day Shift, 10:30 AM – 7:30 PM`.
- **New timing…** opens start and end time fields. Saving creates a reusable shift with the usual defaults:
  60 minutes unpaid break, Monday to Saturday, 15 minutes grace.
- The shift applies from today in the organization's timezone.
- Not shown when editing a user. Later changes stay in Work Schedule → Assignments.

## Breaks (desktop app)

- **Pause** becomes **Take a break**. It lists the organization's active break types with allowed minutes and paid/unpaid.
  One click on a type starts the break. A note is optional.
- During a break the app shows its name, time used and time allowed, and an **End break** button.
- The tray menu offers the same types under "Take a break", and "End break".
- An automatic pause (screen lock, outside working hours) is not a break and keeps "Paused" and "Resume".
- If no break types exist, one plain "Break" choice is offered so nobody is stuck.

## Recording

- The desktop sends the chosen break type's ID with the break. The server records that exact type.
- Text matching stays for desktop versions already installed, with an exact name match first and "meeting" → Meeting.
- A break that the current sync says nothing about keeps the type it already has. Today it is relabelled "Other Break"
  when a day has more than 100 activity segments or the employee uses two devices.
- A break that runs past midnight keeps its type.

## Meeting

- New break type `Meeting`, code `meeting`, paid, 60 minutes, editable in Break Settings.
- Added to existing organizations by a migration, and to new organizations when they are created.
  An organization that already has a type named "Meeting" is left alone.
- Paid means it does not reduce net hours in attendance. It is still not "active time" in the activity reports,
  the same as a paid tea break today.

## Approaches

1. **Send the break type's ID (chosen).** Exact for any type an admin adds or renames. Needs one new field in the sync.
2. **Send only the type's name and match on text.** No new field, but a renamed type or a note mentioning
   another break would be recorded wrongly.
3. **Have the desktop call the existing start/end break actions.** Unused by any app today. It would need its own offline
   handling, and the desktop sync would record the same break a second time.

For Add user, the shift ID goes in the same save request, so a failure cannot leave a new user without the chosen shift
unnoticed. The alternative, a second request after saving, can.

## Constraints

- The server deploys before desktop apps update, so old desktop versions must keep working against the new server.
- The server accepts a new employee without a shift, so an admin page left open during the update keeps working.
  The form is what makes it required.
- Nothing is deployed, released or pushed as part of this work.

## Not included

- Editing shifts from Edit user, changing how the 8-hour early checkout rule counts time, or rewriting past days.
