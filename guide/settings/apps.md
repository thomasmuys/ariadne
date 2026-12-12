# Apps

## Browser

Whether Ariadne is your default browser, which profile opens links from other apps, where web links open, where browser downloads are saved, where agents browse, whether ads and trackers are blocked, which extensions each profile runs, what sites may use, and bookmarks to import from other browsers. Each [browser](/use/browser) profile keeps its own sign-ins and cookies. Add, rename or remove profiles from the profile menu at the end of the browser's tab row. **Open the browser** takes you there.

Under **Default browser**, whether Ariadne is your computer's default browser. While another browser is, **Make default** opens Windows' Default apps page on Ariadne, where you choose **Set default**; see [Make Ariadne your default browser](/use/browser#make-ariadne-your-default-browser). Once it is, links you click in other apps open in a new Ariadne tab. A copy of Ariadne that wasn't set up with its installer can't be the default and says so. This part doesn't show on Linux.

Under **Links from other apps**, the sites you send to a profile. A link you click in another app opens in the profile you used last, unless its site is listed here: then it opens in that site's profile. Type a site in the field, such as `teams.microsoft.com`, pick the profile after **in** and press **Add**. A site that starts with `*.`, such as `*.contoso.com`, covers `contoso.com` and every address that ends in `.contoso.com`. You can also paste a whole link: Ariadne keeps only its site. A `*.` needs a name with a dot after it, so `*.com` isn't taken. When several sites cover a link, the closest one wins, so `mail.contoso.com` beats `*.contoso.com`. Adding a site that is already listed changes its profile. **Remove** takes a site off the list, and removing a profile removes its sites too. Links you click inside Ariadne keep opening in the profile you are in.

Under **Links**, **Open web links in** chooses where a web link you click in a page, a task, a mail message, a PDF, the assistant, an agent run or Help opens. **Ariadne’s browser**, the default, opens it in a new [browser](/use/browser) tab and shows the Browser. **Your default browser** sends it to your computer's browser instead. Signing in to a mail account or an AI tool always opens your default browser, whatever you pick.

Under **Tabs at start**, **On start** chooses what the browser shows when Ariadne starts again. **Continue where you left off**, the default, brings back every tab you had open, after a restart, an update or a crash too, in its profile and place and with its back and forward pages. **Open a new tab** brings back only your [pinned tabs](/use/browser#reorder-and-pin-tabs) and opens a new tab after them.

Under **Downloads**, the folder [downloaded files](/use/browser#downloads) go to: your system's Downloads folder until you pick another. **Change folder…** picks another, such as one on a NAS; **Use the Downloads folder** goes back.

Under **Agents**, **Agents browse in** picks the profile [tabs that agents open](/use/browser#agents-in-the-browser) use. **Agents’ own profile**, the default, starts signed out of every site, so a page an agent reads can't make it act in your mail or other accounts. Pick one of your profiles instead when an agent needs your sign-ins; it then browses signed in wherever you are in that profile. Tabs agents already opened stay where they are; the choice applies to the next one. If you delete the profile agents use, they go back to their own. Agents’ own profile stays signed in to any site an agent, or you in an agent's tab, signed in to. **Clear agents’ sign-ins** signs it out of every site again: press it, then press **Clear? Agents’ tabs close** within a few seconds. It closes agents' tabs in their own profile in every window and removes its cookies, site data and cache; your profiles and agents' tabs in them stay as they are.

Under **Ads and trackers**, **Block ads and trackers in every profile, agents’ too** is ticked to start with; untick it to let ads and trackers load on every site (see [Ads and trackers](/use/browser#ads-and-trackers)). Tabs already open change once you reload them. The line under it says when the filter lists were last updated, and why if the last update failed; Ariadne then tries again within an hour. Below are the sites where you unticked **Block ads and trackers** in the **Site** menu. **Block again** blocks ads on that site again.

Under **Site permissions**, every site you allowed or blocked from using your camera, microphone, notifications, location or clipboard, with what you answered, such as **Camera allowed, Microphone allowed**. When you have more than one profile, each row also names the profile. **Reset** forgets that site's answers, so it [asks again](/use/browser#camera-microphone-and-other-permissions) next time.

Under **Extensions**, the Chrome extensions each of your profiles runs, grouped by profile. **Chrome Web Store** opens the store in a tab of that profile: press **Add to Chrome** on an extension's page and say yes to install it there (see [Extensions](/use/browser#extensions)). **Add extension…** picks an extension's unpacked folder and turns it on in that profile instead. Either way, its button then shows at the right of the address bar. A row says _Chrome Web Store_ for an extension installed from there, which updates by itself. The tick box on each row turns an extension off or back on, and **Remove** takes it off the list. Removing one from the store also deletes its files; for a folder you added, Ariadne never deletes the folder. Removing an extension from the store on its store page takes it off the list too. A row says when an extension couldn't load and why. A profile runs at most 20 extensions. Agents' own profile runs none; a profile agents browse in says that its extensions also run on the pages agents open.

Under **Import bookmarks**, bring in the bookmarks you already have. **Import from** lists Chrome and Edge on this computer, one line per profile when a browser has several; choose one and press **Import**. **Import from a file…** takes a bookmarks file that a browser exported (an `.html` file; Chrome, Edge, Firefox and Safari all make one). Ariadne then says how many bookmarks it added. A site you've bookmarked already keeps its bookmark and name and isn't added again, so importing twice is safe. Folders aren't kept: every bookmark joins your one list, and keeps the date you added it in the other browser, so the list stays newest first. Ariadne keeps at most 2,000 bookmarks and says how many it left out.

## Mail

Shows which account [Mail](/use/mail) reads and opens Mail, where you connect, reconnect or disconnect the account.

**Snoozed and scheduled mail** says where they are kept: in Ariadne on this computer, not on the mail server, so your other mail apps still show snoozed mail in the inbox. [Scheduled mail](/use/mail#send-later) goes out only while Ariadne runs; mail due while it was closed goes at the next start, and Ariadne says so.

## Calendars

Shows your [calendar subscriptions](/use/calendars). **Add a calendar** (or **Manage calendars**, once you have one) opens the calendars dialog, where you add, rename, recolour and remove them.

Each calendar shows when it last updated successfully. If an update fails, Ariadne keeps the last good copy of your events and tells you what went wrong. Press **Try again** beside the calendar to check it now. Otherwise Ariadne checks every 30 minutes.

After three failed attempts in a row, **Status** lists **Calendars** once under **Needs you**. Select it to open these settings. The warning clears when the calendar updates again.
