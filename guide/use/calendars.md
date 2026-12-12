# Calendars

Events from your Outlook, Google or iCloud calendars show in the [Calendar](/use/calendar) view and beside your tasks in the [task calendar](/use/tasks#layouts), and today's events show in the **Agenda** on [Home and today's note](/use/home), where **Meeting note** makes a page for a meeting and **Join** opens its call. Click an event to see its details. Ariadne reads a calendar through its published (ICS) link and never changes it.

## Open an event

Click an event, or Tab to it and press Enter, anywhere it shows: the [Calendar](/use/calendar) view, the task calendar, [Upcoming](/use/upcoming) and the Agenda on [Home and today's note](/use/home). Its details open with:

- **When** it is, **Where** (a web address there opens when clicked), and which calendar it comes from;
- **Call**: the meeting's Microsoft Teams, Google Meet, Zoom or Webex call, when it has one;
- the **Organiser** and the **Attendees** (press **Show all** when there are many);
- its **Description**, with its links clickable. They open where your [links](/settings/apps#browser) open.

![An event's details over the Calendar view, with Join for its Teams call](/shots/event-details.png)

**Join** opens the call in your browser, which hands it to the Teams, Zoom or Webex app when you have it. **Meeting note** makes the event's [meeting note](/use/home#meeting-notes), or opens the one it has. **Close**, Esc or a click beside the details takes you back to the event.

The details update while you read them when Ariadne fetches changes from your calendar. If the event was moved off the calendar or cancelled, a message appears and you can press **Close**.

## Join a call

The Agenda shows **Join** next to the meeting under way, or the next one, when it has a call. From anywhere, press **Ctrl+K** and choose **Join the meeting under way or next**: Ariadne opens the call of the meeting that is on now, or else the next one today.

The [assistant](/use/assistant) and [agents](/use/agent-runs) can read your agenda for a range of dates and look up a meeting's organiser, guests, location, description and call link. They see only calendars you show. Try asking “Who's coming to tomorrow's review and where are we meeting?”

## Before a meeting

Five minutes before each meeting, Ariadne shows a desktop notification with its title, when it starts, its time and its call, such as _Starts in 5 minutes · 14:00–15:00 · Zoom call_. When the meeting has a call link, **Join** on the notification opens the call (on Windows and macOS; Linux shows no buttons). A click on the notification opens the meeting's details in the Calendar view, with **Join** first, so Enter joins.

- Each meeting notifies once, also after you restart Ariadne, and again if it moves to another time.
- All-day events, meetings on calendars you hid, and meetings you declined don't notify. Ariadne knows you declined when the calendar lists you as declining, by your mail account's address or, on Google, the address the calendar is named after.
- If Ariadne was closed or your computer asleep at the time, the notification comes when it is back, as long as the meeting began less than 10 minutes ago.
- Ariadne notifies only while it is open.

Pick how long before (**1**, **5**, **10** or **15 minutes**, or **Off**) under **Notify before meetings** in [Settings › Notifications](/settings/general#notifications). You can also ask an agent to check or change this setting, for example “Notify me 10 minutes before meetings.” The assistant can check it. Turning all notifications off there turns these off too, and your system's Do Not Disturb or Focus hides them like any other.

## Add a calendar

1. Copy your calendar's ICS link:
   - **Outlook on the web**: Settings › Calendar › Shared calendars › **Publish a calendar**, choose **Can view all details**, press **Publish** and copy the **ICS** link.
   - **Google Calendar**: the calendar's Settings › **Secret address in iCal format**.
   - **iCloud**: share the calendar as a **Public Calendar** and copy its link.
2. In **Tasks**, switch to **Calendar** and press **Add a calendar** (or **Calendars**). You can also open this from [Settings › Apps › Calendars](/settings/apps#calendars).
3. Paste the link and press **Add**. The calendar appears with its name and when it was last updated.

Recurring events show on every day they repeat. In the dialog you can rename a calendar, change its colour, or **Remove** it (press twice).

## Paste a link again

Backups leave calendar links out, since a link like Google's secret address lets anyone who has it read the calendar. When you restore a backup on another computer, the calendars show **not updated** above the grid, and the dialog says **Backups leave calendar links out** under each one. Open **Calendars**, paste the calendar's ICS link into the field under it and press **Save**.

## Show and hide

Untick a calendar above the grid to hide its events. It stays hidden after a restart until you tick it again.
