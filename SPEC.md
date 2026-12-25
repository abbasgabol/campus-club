Campus Club build spec
Dec 25, 2026 · Abbas
Your task
You are building Campus Club, a collaboration and portfolio platform for students and early
professionals. The landing page and auth pages already exist. Build everything in this
document, covering all that a user sees after logging in.
You are working alone overnight. Nobody will answer questions or approve steps, so keep
going until every feature here is built and tested.
How to work
1. Read the whole repository and this document first. Save a copy of this document in the
repository as SPEC.md .
2. Check the current stack and whether authentication really works or is only UI.
3. Keep the existing stack. If there is no backend, use Supabase (Postgres, auth, storage,
realtime) or the closest fit for the stack.
4. Work on a new branch and commit after each working feature. Do not merge, deploy to
production, force-push or delete existing data.
5. Make reasonable decisions yourself and record them in PROGRESS.md .
6. If something needs an account, key or payment that you do not have, build it behind
environment variables with a local or mock fallback. Add it to .env.example and
PROGRESS.md , then continue.
7. If you are stuck on a feature, record why and move to the next one.
The product
Students show their work, post what they want to build, receive pitches and pick a team.
The social feed supports that. The audience includes tech, design, marketing and
entrepreneurship, so do not limit skills or roles to coding.
Logged-in navigation: Home, Collaborate, Events, People, Communities, Messages,
Notifications, Profile.
1 / 6
Features
Onboarding
• Profile setup: name, username, photo, university, degree, year, city
• Skills and interests from a shared tag list
• “Looking for”: teammates, co-founder, hackathon team, mentor
• Optional student badge through university email verification
Home feed
• Posts: update, achievement or project, with text, images and links
• Likes (one per user) and comments; authors can edit and delete their own
• Tabs: Latest and My connections
• Collaboration and hackathon team requests appear in the feed
• Bookmark posts and copy their link
Profile and portfolio
• Photo, headline, bio, university, skills, social links
• Projects: title, tagline, description, cover, tech tags, live link, GitHub link, role
• Tag project collaborators; it shows on their profile once they accept
• GitHub import of repository name, description and languages
• Education, work, volunteering, achievements, certificates
• Public view of other users with a connection request button
Collaborate
• Requests for a project, hackathon team or co-founder
• Fields: title, idea, skills needed, open spots, time commitment, deadline, remote or city
• Pitch: one line up to 200 characters plus the applicant’s profile; one per request
• Only the owner manages pitches: shortlist, accept, decline
• Status: open, filled, closed; filled automatically when spots are taken
• Filters: skill, type, university, remote
• Team space: member list, group chat, task checklist
• Suggested matches ranked by skill overlap
People, messages and notifications
• Search by name, skill, university and “looking for”
2 / 6
• Send, accept, decline and remove connections
• Direct messages between connections and teammates
• Notifications for connections, likes, comments, pitches and acceptances
• Email alerts for pitches and acceptances, with an off switch
• Communities: groups by domain that users can join and post in
• Mentorship: mentors offer time slots and students book them
Events and revenue
• Organizer accounts for universities and organizations, approved by an admin
• Listing: banner, dates, deadline, venue or online, prize, eligibility, external sign-up link
• Events page with filters by type and date, and saved events
• Find teammates: team requests linked to an event
• Paid featured placement on Events and in the feed, labelled Sponsored
• Organizer dashboard: views, saves, sign-up link clicks, campaign dates
• Listing is free. For payment, create invoice records that an admin marks as paid before
featuring; no payment gateway yet
• Report clicks as clicks, not as confirmed sign-ups
Safety and admin
• Report and block users and content
• Admin panel: review reports, remove content, suspend users, approve organizers
• Email and phone hidden by default; users choose who can message them
• Rate limits on posts, pitches, requests and messages
Account and authentication
• Sign up, log in, log out, email verification, Google and GitHub sign-in
• Forgot password: single-use expiring link, the same response whether or not the
account exists, rate limited (OWASP guidance)
• Change password or email only after re-entering the current password
• View active sessions and log out of other devices
• Deactivate or permanently delete the account, and download own data
Settings
• Profile visibility, who can send messages and requests, email and in-app notification
choices
3 / 6
• Blocked users list, connected accounts, light and dark theme
Search and discovery
• One search bar across people, projects, posts, requests, events and communities
• Hashtags, trending topics, suggested people, pagination on every list
Posting and messaging extras
• Mentions, replies to comments, reposts, drafts, polls
• Image uploads with type and size checks, compression and alt text
• Message read status, typing indicator, attachments, unread counts, mute
• Browser push notifications
Trust and reputation
• Skill endorsements and written recommendations from connections; the profile owner
approves what shows
• Profile completion meter and profile view counts
• Teammate reviews after a project closes
Moderation and legal
• Terms of use, privacy policy and community guidelines pages; users accept them before
posting (Google Play requires this for apps with user content)
• Filter for abusive words and spam, with a moderation queue and an appeal form
• Ban non-consensual intimate images, including AI-made ones
• Contact, help and feedback pages; cookie notice
• Admin action log and platform statistics
• Mark legal text as a draft for the team to review
Public pages and launch
• Shareable public profiles and projects, only if the user turns this on
• Page titles, social preview images, sitemap
• Installable on phones as a progressive web app
• Accessible by keyboard and screen reader, with readable contrast
• Invite links, welcome checklist, 404 and error pages
4 / 6
Running the app
• Secure sessions, protection against cross-site scripting and request forgery, security
headers
• Error logging, privacy-respecting usage analytics, database backup instructions
• Automated tests for the main flows, a CI check, a README with deployment steps
Data and access rules
Enforce these on the server or in database policies; hiding a button is not enough.
• Users edit only their own profile, skills, projects, experience and posts. Only admins
change roles or remove other people’s content.
• Pitches are readable only by the applicant and the request owner.
• Messages and team spaces are readable only by their members.
• A connection is created by the sender and accepted only by the receiver.
• Organizers edit only their own events. Only admins approve organizers and set featured
placement.
• Notifications are readable only by their recipient. Reports are readable only by admins
and the reporter.
Build order
1. Authentication, account management, database, onboarding, legal pages
2. Profile, projects, settings
3. Feed, likes, comments, uploads
4. Collaboration requests, pitches, team space
5. People, connections, notifications, messages
6. Events, organizer accounts, safety, moderation and admin
7. Search, communities, mentorship, endorsements and reviews
8. GitHub import, email and push alerts, suggested matches, drafts, polls, reposts
9. Public pages, installable app, accessibility, security check, tests, README
Quality rules
• Reuse the existing colors, fonts and components. Do not redesign existing pages.
• Validate all input, including links. Never commit secrets.
• Every page has loading, empty and error states and works on mobile.
5 / 6
• Use database migrations and add seed data.
• After each step, run the app and tests and fix failures before continuing.
• Test access rules, especially private pitches and messages.
When you finish
Update PROGRESS.md with what works, what is mocked or incomplete, test results, and the
exact steps to run the app and add real keys.
6 / 6