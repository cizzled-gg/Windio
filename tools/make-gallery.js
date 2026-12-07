/* Run: node tools/make-gallery.js — builds the starter templates in gallery/ (gallery/index.json + gallery/projects/*.ftproj).
 * Add your own: put a .ftproj in gallery/projects/ and list it in gallery/index.json. */
const fs = require('fs'), path = require('path'), vm = require('vm');
const ctx = vm.createContext({ console, JSON, Math, Date, Promise, Blob, File, btoa, atob, TextEncoder, Uint8Array, setTimeout, clearTimeout, URL });
ctx.globalThis = ctx;
for (const f of ['core', 'store', 'model', 'memfs', 'bundle']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'), ctx);
const FT = ctx.FT, M = FT.model;
const out = path.join(__dirname, '..', 'gallery');

async function build(spec) {
  const mem = FT.memfs.create(spec.id);
  await M.create(mem, { title: spec.title, description: spec.description, type: 'Web app' });
  const b = await M.addBlock({ name: spec.block, description: spec.blockDesc });
  const s = await M.addSeq(b.id, { name: spec.seq, description: spec.seqDesc });
  const frames = [];
  for (const f of spec.frames) frames.push(await M.addFrame(s.id, { name: f.name }));
  for (let i = 0; i < spec.frames.length; i++) {
    const fr = await M.getFrame(frames[i].id), def = spec.frames[i];
    fr.notes = def.notes || '';
    let y = 40;
    for (const e of def.els) {
      const el = M.newElement(e.type, { name: e.name, x: e.x == null ? 60 : e.x, y: e.y == null ? y : e.y, w: e.w || 360, h: e.h || (e.type === 'text' ? 36 : 48) });
      if (e.text) el.visual.text = e.text;
      if (e.fill) el.visual.fill = e.fill;
      if (e.notes) el.notes = e.notes;
      if (e.goto != null) el.controls.events.push({ id: FT.uid('ev'), trigger: 'onClick', actions: [{ id: FT.uid('ac'), type: 'gotoFrame', frameId: frames[e.goto].id, condition: '', note: '' }] });
      fr.elements.push(el); y = (e.y == null ? y : e.y) + (e.h || 48) + 16;
    }
    M.scheduleSave(fr);
  }
  await M.flush();
  const bundle = await FT.bundle.pack(mem, { author: 'Feature Tracker starter' });
  M.close();
  return bundle;
}
const SPECS = [
  { id: 'login-flow', title: 'Login & sign-up flow', description: 'Sign in, wrong password, forgot password — the screens and the decisions behind them.', tags: ['auth', 'forms', 'errors'],
    block: 'Authentication', blockDesc: 'Everything about getting into the app', seq: 'Sign in', seqDesc: 'The happy path and the failures',
    frames: [
      { name: 'Sign in', notes: 'Email + password. Show/hide password. Disable the button while the request is running.', els: [
        { type: 'text', name: 'Title', text: 'Welcome back' }, { type: 'textbox', name: 'Email' }, { type: 'textbox', name: 'Password', notes: 'Type=password with a show toggle.' },
        { type: 'button', name: 'Sign in', text: 'Sign in', goto: 2 }, { type: 'button', name: 'Forgot password', text: 'Forgot password?', goto: 1, fill: '#e8edff' }] },
      { name: 'Forgot password', notes: 'Always say "if that address exists, we sent a link" so accounts cannot be probed.', els: [
        { type: 'text', name: 'Title', text: 'Reset your password' }, { type: 'textbox', name: 'Email' }, { type: 'button', name: 'Send link', text: 'Send reset link', goto: 0 }] },
      { name: 'Wrong password', notes: 'Inline message under the field, not a popup. Keep what they typed. After 5 tries: slow down, do not lock out.', els: [
        { type: 'text', name: 'Error', text: 'That email or password is not right.', fill: '#fde8e8' }, { type: 'button', name: 'Try again', text: 'Try again', goto: 0 }] },
    ] },
  { id: 'empty-states', title: 'Empty, loading and error states', description: 'The three screens every list needs and everyone forgets: nothing yet, loading, and failed.', tags: ['states', 'lists', 'errors'],
    block: 'List screen', blockDesc: 'One list, all its states', seq: 'States', seqDesc: 'Loading → empty / data / error',
    frames: [
      { name: 'Loading', notes: 'Skeleton rows, not a spinner on a blank page. Show after 300 ms so fast loads do not flash.', els: [{ type: 'shape', name: 'Skeleton row 1', fill: '#e3e6ee' }, { type: 'shape', name: 'Skeleton row 2', fill: '#e3e6ee' }, { type: 'shape', name: 'Skeleton row 3', fill: '#e3e6ee' }] },
      { name: 'Empty', notes: 'Say what goes here and give the one action that fills it.', els: [{ type: 'text', name: 'Message', text: 'Nothing here yet' }, { type: 'button', name: 'Create first item', text: 'Create your first one', goto: 3 }] },
      { name: 'Error', notes: 'Say what happened in plain words and offer Retry. Keep old data visible if you have it.', els: [{ type: 'text', name: 'Message', text: 'We could not load this.', fill: '#fde8e8' }, { type: 'button', name: 'Retry', text: 'Retry', goto: 0 }] },
      { name: 'With data', notes: 'The normal case, designed last.', els: [{ type: 'shape', name: 'Row 1' }, { type: 'shape', name: 'Row 2' }] },
    ] },
  { id: 'checkout', title: 'Checkout in three steps', description: 'Cart, details, payment, confirmation. What changes between steps and what must never be lost.', tags: ['commerce', 'forms', 'flow'],
    block: 'Checkout', blockDesc: 'From cart to confirmation', seq: 'Happy path', seqDesc: 'Four screens',
    frames: [
      { name: 'Cart', notes: 'Show the total including shipping early — surprises here cause abandonment.', els: [{ type: 'text', name: 'Title', text: 'Your cart' }, { type: 'shape', name: 'Item list', h: 120 }, { type: 'button', name: 'Checkout', text: 'Checkout', goto: 1 }] },
      { name: 'Details', notes: 'Autofill-friendly fields; guest checkout is the default.', els: [{ type: 'textbox', name: 'Name' }, { type: 'textbox', name: 'Address' }, { type: 'button', name: 'Continue', text: 'Continue', goto: 2 }, { type: 'button', name: 'Back', text: 'Back', goto: 0, fill: '#e8edff' }] },
      { name: 'Payment', notes: 'Never store card data yourself; use the provider\'s fields. Keep Back working without losing input.', els: [{ type: 'shape', name: 'Card fields (provider)', h: 90 }, { type: 'button', name: 'Pay', text: 'Pay now', goto: 3 }] },
      { name: 'Confirmation', notes: 'Order number, what happens next, a way to get a receipt.', els: [{ type: 'text', name: 'Thanks', text: 'Thank you! Order #1234' }] },
    ] },
  { id: 'settings-screen', title: 'Settings screen', description: 'Grouped settings, instant-save toggles, and the dangerous actions kept apart.', tags: ['settings', 'forms', 'toggles'],
    block: 'Settings', blockDesc: 'Where people change how the app behaves', seq: 'Settings', seqDesc: 'List, a sub-page, and the danger zone',
    frames: [
      { name: 'Settings home', notes: 'Group by what people think about (Account, Notifications, Privacy), not by what the code calls it. Toggles save immediately and show a brief "Saved".', els: [
        { type: 'text', name: 'Title', text: 'Settings' }, { type: 'button', name: 'Account row', text: 'Account  ›', goto: 1, fill: '#e8edff' }, { type: 'button', name: 'Notifications row', text: 'Notifications  ›', fill: '#e8edff' },
        { type: 'button', name: 'Privacy row', text: 'Privacy  ›', fill: '#e8edff' }, { type: 'button', name: 'Delete account', text: 'Delete my account…', goto: 2, fill: '#fde8e8' }] },
      { name: 'Account', notes: 'Email change needs the password again. Show which fields are saved automatically and which need a Save button — never mix both on one page.', els: [
        { type: 'textbox', name: 'Display name' }, { type: 'textbox', name: 'Email' }, { type: 'button', name: 'Save', text: 'Save changes', goto: 0 }, { type: 'button', name: 'Back', text: 'Back', goto: 0, fill: '#e8edff' }] },
      { name: 'Delete account', notes: 'Say exactly what is lost and for how long it can be undone. Make the person type a word or their email to confirm. Offer "export my data" first.', els: [
        { type: 'text', name: 'Warning', text: 'This removes your projects for good.', fill: '#fde8e8' }, { type: 'textbox', name: 'Type DELETE' }, { type: 'button', name: 'Confirm delete', text: 'Delete forever', fill: '#fde8e8' }, { type: 'button', name: 'Cancel', text: 'Keep my account', goto: 0 }] },
    ] },
  { id: 'search-filters', title: 'Search with filters', description: 'Search box, filter chips, results, and what to show when nothing matches.', tags: ['search', 'lists', 'filters'],
    block: 'Search', blockDesc: 'Finding things', seq: 'Search flow', seqDesc: 'Empty box → results → no results',
    frames: [
      { name: 'Search (idle)', notes: 'Focus the box on arrival. Show recent searches or popular ones instead of a blank page.', els: [
        { type: 'textbox', name: 'Search box' }, { type: 'text', name: 'Recent', text: 'Recent: invoices, onboarding' }, { type: 'button', name: 'Search', text: 'Search', goto: 1 }] },
      { name: 'Results', notes: 'Update as the person types (debounce ~250 ms). Show the count. Filters are chips that can be removed one by one; keep them in the URL so results can be shared.', els: [
        { type: 'textbox', name: 'Search box' }, { type: 'button', name: 'Filter: type', text: 'Type ▾', fill: '#e8edff' }, { type: 'button', name: 'Filter: date', text: 'Date ▾', fill: '#e8edff' },
        { type: 'shape', name: 'Result 1' }, { type: 'shape', name: 'Result 2' }, { type: 'button', name: 'Too narrow', text: 'Try a very specific filter', goto: 2, fill: '#f6f6f6' }] },
      { name: 'No results', notes: 'Say what was searched, suggest removing a filter, and offer the one most likely next step (spelling, broader terms).', els: [
        { type: 'text', name: 'Message', text: 'Nothing matches “invoicez” with those filters.' }, { type: 'button', name: 'Clear filters', text: 'Clear filters', goto: 1 }] },
    ] },
  { id: 'onboarding-tour', title: 'Onboarding in four screens', description: 'Welcome, one choice, one quick win, done — without a long tour nobody reads.', tags: ['onboarding', 'first-run'],
    block: 'First run', blockDesc: 'The first two minutes', seq: 'Onboarding', seqDesc: 'Welcome → choose → first action → home',
    frames: [
      { name: 'Welcome', notes: 'One sentence of value, one button. A Skip link on every screen.', els: [{ type: 'text', name: 'Headline', text: 'Plan your app before you build it' }, { type: 'button', name: 'Start', text: 'Get started', goto: 1 }, { type: 'button', name: 'Skip', text: 'Skip', goto: 3, fill: '#e8edff' }] },
      { name: 'Choose your goal', notes: 'Ask only what changes what you show next. Three choices, not ten. Remember the answer.', els: [{ type: 'button', name: 'Goal A', text: 'Design an app', goto: 2 }, { type: 'button', name: 'Goal B', text: 'Plan a website', goto: 2 }, { type: 'button', name: 'Goal C', text: 'Just looking', goto: 3, fill: '#e8edff' }] },
      { name: 'First quick win', notes: 'Let them make something real in under a minute (a pre-filled example they can edit). Success here predicts they come back.', els: [{ type: 'text', name: 'Prompt', text: 'Name your first screen' }, { type: 'textbox', name: 'Screen name' }, { type: 'button', name: 'Create', text: 'Create it', goto: 3 }] },
      { name: 'Home (first time)', notes: 'Show a small checklist of next steps instead of a tour. It disappears when finished.', els: [{ type: 'text', name: 'Welcome', text: 'You are set up!' }, { type: 'shape', name: 'Checklist', h: 100 }] },
    ] },
  { id: 'notifications-center', title: 'Notifications center', description: 'Bell, unread count, list with actions, empty state, and preferences.', tags: ['notifications', 'lists'],
    block: 'Notifications', blockDesc: 'Telling people things without nagging', seq: 'Inbox', seqDesc: 'Bell → list → empty → preferences',
    frames: [
      { name: 'Bell with badge', notes: 'Badge counts unread, caps at 9+. Never badge for things the person did themselves.', els: [{ type: 'button', name: 'Bell', text: '🔔 3', goto: 1, w: 90 }] },
      { name: 'List', notes: 'Newest first, unread has a dot. One tap opens the thing it is about and marks it read. "Mark all read" at the top.', els: [
        { type: 'button', name: 'Mark all read', text: 'Mark all read', goto: 2, fill: '#e8edff' }, { type: 'shape', name: 'Item (unread)', h: 64 }, { type: 'shape', name: 'Item (read)', h: 64 }, { type: 'button', name: 'Preferences', text: 'Notification settings', goto: 3, fill: '#f6f6f6' }] },
      { name: 'Empty', notes: 'Friendly and short: "You are all caught up". Link to preferences so people can ask for more (or less).', els: [{ type: 'text', name: 'Message', text: 'You are all caught up.' }] },
      { name: 'Preferences', notes: 'Per kind of notification and per channel (in-app, email, push). Defaults should be quiet; explain what each costs in interruptions.', els: [{ type: 'shape', name: 'Comments row' }, { type: 'shape', name: 'Mentions row' }, { type: 'shape', name: 'Weekly summary row' }, { type: 'button', name: 'Back', text: 'Back', goto: 1 }] },
    ] },
  { id: 'chat-screen', title: 'Chat conversation', description: 'Message list, composer, sending/failed states, typing indicator.', tags: ['chat', 'realtime', 'states'],
    block: 'Messaging', blockDesc: 'A conversation view', seq: 'Conversation', seqDesc: 'Normal, sending, failed',
    frames: [
      { name: 'Conversation', notes: 'Stick to the bottom when new messages arrive unless the person has scrolled up — then show a "New messages" pill. Group messages by sender and time.', els: [
        { type: 'shape', name: 'Message (them)', w: 240, h: 44, x: 40 }, { type: 'shape', name: 'Message (me)', w: 240, h: 44, x: 200, fill: '#cfd9ff' }, { type: 'text', name: 'Typing', text: 'Sam is typing…' }, { type: 'textbox', name: 'Composer' }, { type: 'button', name: 'Send', text: 'Send', goto: 1, w: 90 }] },
      { name: 'Sending', notes: 'Show the message at once, greyed, with a small clock. Do not block the composer.', els: [{ type: 'shape', name: 'Message (sending)', fill: '#e8e8e8' }, { type: 'text', name: 'Status', text: 'Sending…' }, { type: 'button', name: 'Fail it', text: '(network drops)', goto: 2, fill: '#f6f6f6' }] },
      { name: 'Failed', notes: 'Say it failed in the message itself with Retry and Delete. Never silently drop it. Keep the text for retry even after a reload.', els: [{ type: 'shape', name: 'Message (failed)', fill: '#fde8e8' }, { type: 'button', name: 'Retry', text: 'Retry', goto: 0 }] },
    ] },
  { id: 'profile-editor', title: 'Profile editor', description: 'Avatar, name, bio with character count, validation, unsaved-changes guard.', tags: ['profile', 'forms', 'validation'],
    block: 'Profile', blockDesc: 'Editing who you are', seq: 'Edit profile', seqDesc: 'Pristine → editing → error → leaving',
    frames: [
      { name: 'Viewing', notes: 'Show the profile as others see it, with one Edit button.', els: [{ type: 'shape', name: 'Avatar', w: 90, h: 90 }, { type: 'text', name: 'Name', text: 'Alex Rivera' }, { type: 'button', name: 'Edit', text: 'Edit profile', goto: 1 }] },
      { name: 'Editing', notes: 'Save is disabled until something changed. Show the bio character count (160). Validate on blur, not on every key.', els: [
        { type: 'shape', name: 'Avatar (tap to change)', w: 90, h: 90 }, { type: 'textbox', name: 'Name' }, { type: 'textbox', name: 'Bio', h: 80 }, { type: 'text', name: 'Count', text: '42 / 160' }, { type: 'button', name: 'Save', text: 'Save', goto: 0 }, { type: 'button', name: 'Cancel', text: 'Cancel', goto: 3, fill: '#e8edff' }, { type: 'button', name: 'Bad name', text: '(name left empty)', goto: 2, fill: '#f6f6f6' }] },
      { name: 'Validation error', notes: 'Put the message next to the field, in words ("Add a name so people know who you are"), and move focus to the field.', els: [{ type: 'textbox', name: 'Name (error)', fill: '#fde8e8' }, { type: 'text', name: 'Error', text: 'Add a name so people know who you are.' }, { type: 'button', name: 'Back', text: 'Back', goto: 1 }] },
      { name: 'Unsaved changes', notes: 'Only ask when something really changed. Buttons say what they do: "Keep editing" / "Discard changes".', els: [{ type: 'text', name: 'Question', text: 'Discard your changes?' }, { type: 'button', name: 'Keep editing', text: 'Keep editing', goto: 1 }, { type: 'button', name: 'Discard', text: 'Discard changes', goto: 0, fill: '#fde8e8' }] },
    ] },
  { id: 'pricing-page', title: 'Pricing page', description: 'Three plans, a highlighted one, billing toggle, and the questions people really have.', tags: ['pricing', 'marketing', 'conversion'],
    block: 'Pricing', blockDesc: 'Choosing a plan', seq: 'Pricing', seqDesc: 'Plans → sign-up → confirmation',
    frames: [
      { name: 'Plans', notes: 'Three plans max. Highlight the one most people should pick. Show the yearly saving as money, not a percentage. The price must include everything that will be charged.', els: [
        { type: 'button', name: 'Monthly / yearly', text: 'Monthly  |  Yearly (2 months free)', fill: '#e8edff' }, { type: 'button', name: 'Free', text: 'Free — $0', goto: 1, fill: '#f6f6f6' }, { type: 'button', name: 'Pro', text: 'Pro — $9 / month  ★ most popular', goto: 1 }, { type: 'button', name: 'Team', text: 'Team — $29 / month', goto: 1, fill: '#f6f6f6' }, { type: 'text', name: 'Questions', text: 'Can I cancel any time? Yes.' }] },
      { name: 'Sign up for plan', notes: 'Repeat the chosen plan and price at the top. Ask only for what billing needs.', els: [{ type: 'text', name: 'Chosen plan', text: 'Pro — $9 / month' }, { type: 'textbox', name: 'Email' }, { type: 'button', name: 'Continue', text: 'Continue to payment', goto: 2 }, { type: 'button', name: 'Change plan', text: 'Change plan', goto: 0, fill: '#e8edff' }] },
      { name: 'Welcome', notes: 'Confirm what they bought, when they are charged next, and how to cancel. Send a receipt by email.', els: [{ type: 'text', name: 'Thanks', text: 'You are on Pro. Next charge: Jan 5.' }] },
    ] },
  { id: 'file-upload', title: 'File upload', description: 'Choose or drop, progress, success, too big, wrong type, and cancel.', tags: ['upload', 'states', 'errors'],
    block: 'Uploads', blockDesc: 'Getting a file into the app', seq: 'Upload', seqDesc: 'Idle → uploading → done or failed',
    frames: [
      { name: 'Idle', notes: 'A drop zone that also works as a button (keyboard and phones). State the allowed types and the size limit up front.', els: [{ type: 'shape', name: 'Drop zone', h: 140 }, { type: 'text', name: 'Hint', text: 'PNG or JPG, up to 5 MB' }, { type: 'button', name: 'Choose file', text: 'Choose a file', goto: 1 }] },
      { name: 'Uploading', notes: 'Real progress (bytes), a Cancel button, and the file name. The rest of the page stays usable.', els: [{ type: 'text', name: 'File name', text: 'photo.jpg' }, { type: 'shape', name: 'Progress bar', h: 14 }, { type: 'button', name: 'Cancel', text: 'Cancel', goto: 0, fill: '#e8edff' }, { type: 'button', name: 'Done', text: '(finished)', goto: 2, fill: '#f6f6f6' }, { type: 'button', name: 'Too big', text: '(too big)', goto: 3, fill: '#f6f6f6' }] },
      { name: 'Done', notes: 'Show a thumbnail or the file name with Replace and Remove. Say where it went.', els: [{ type: 'text', name: 'Success', text: 'photo.jpg uploaded' }, { type: 'button', name: 'Replace', text: 'Replace', goto: 0, fill: '#e8edff' }] },
      { name: 'Error: too big', notes: 'Tell them the limit and the size they tried, and what to do (compress, choose another). Keep the drop zone ready for another try.', els: [{ type: 'text', name: 'Error', text: 'That file is 12 MB. The limit is 5 MB.', fill: '#fde8e8' }, { type: 'button', name: 'Try another', text: 'Choose another file', goto: 0 }] },
    ] },
  { id: 'dashboard-overview', title: 'Dashboard overview', description: 'Key numbers, a chart, recent activity, and the loading/empty variants.', tags: ['dashboard', 'data', 'states'],
    block: 'Dashboard', blockDesc: 'The page people land on', seq: 'Dashboard states', seqDesc: 'Loading → normal → no data yet',
    frames: [
      { name: 'Loading', notes: 'Skeletons in the same places as the final cards so nothing jumps.', els: [{ type: 'shape', name: 'Card skeleton 1', fill: '#e3e6ee', h: 70 }, { type: 'shape', name: 'Card skeleton 2', fill: '#e3e6ee', h: 70 }, { type: 'shape', name: 'Chart skeleton', fill: '#e3e6ee', h: 140 }] },
      { name: 'Normal', notes: 'Three numbers that matter, each with the change versus last period. One chart. Date range picker top-right. Every number links to the detail.', els: [
        { type: 'text', name: 'KPI 1', text: 'Visitors  12,430  ▲ 8%' }, { type: 'text', name: 'KPI 2', text: 'Signups  312  ▼ 2%' }, { type: 'shape', name: 'Chart', h: 150 }, { type: 'text', name: 'Activity', text: 'Recent activity…' }, { type: 'button', name: 'Range', text: 'Last 30 days ▾', fill: '#e8edff' }] },
      { name: 'No data yet', notes: 'New account: explain what will appear here and how to get data flowing. One clear action.', els: [{ type: 'text', name: 'Message', text: 'No data yet. Add the tracking snippet to see visitors here.' }, { type: 'button', name: 'Get snippet', text: 'Get the snippet', goto: 1 }] },
    ] },
  { id: 'error-pages', title: 'Error pages', description: '404, 500, offline and no-permission pages that help instead of blame.', tags: ['errors', 'states', 'web'],
    block: 'Errors', blockDesc: 'When things go wrong', seq: 'Error pages', seqDesc: 'Four ways to be lost',
    frames: [
      { name: '404 Not found', notes: 'Say the page is not here, offer search and the home link, and keep the normal navigation. No jokes that hide the way back.', els: [{ type: 'text', name: 'Title', text: 'We cannot find that page' }, { type: 'textbox', name: 'Search' }, { type: 'button', name: 'Home', text: 'Go to the home page', goto: 3 }] },
      { name: '500 Something broke', notes: 'It is our fault, not theirs. Offer Retry, show a short reference code they can quote, and log the details server-side.', els: [{ type: 'text', name: 'Title', text: 'Something went wrong on our side' }, { type: 'text', name: 'Reference', text: 'Reference: 7F3K-92' }, { type: 'button', name: 'Retry', text: 'Try again', goto: 3 }] },
      { name: 'Offline', notes: 'Detect it, say what still works, and retry by itself when the connection returns. Never discard what was typed.', els: [{ type: 'text', name: 'Title', text: 'You are offline' }, { type: 'text', name: 'Detail', text: 'Your changes are saved here and will sync when you reconnect.' }] },
      { name: 'No permission', notes: 'Say who can grant access and give a way to ask. Do not reveal whether the thing exists to people who should not know.', els: [{ type: 'text', name: 'Title', text: 'You need access to see this' }, { type: 'button', name: 'Request access', text: 'Ask the owner for access' }, { type: 'button', name: 'Home', text: 'Back to home', goto: 0, fill: '#e8edff' }] },
    ] },
];
(async () => {
  fs.mkdirSync(path.join(out, 'projects'), { recursive: true });
  const items = [];
  for (const s of SPECS) {
    const b = await build(s);
    fs.writeFileSync(path.join(out, 'projects', s.id + '.ftproj'), JSON.stringify(b));
    items.push({ id: s.id, title: s.title, description: s.description, tags: s.tags, file: 'gallery/projects/' + s.id + '.ftproj', author: 'Feature Tracker starter' });
  }
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ items }, null, 1));
  console.log('wrote', items.length, 'templates to gallery/');
})().catch((e) => { console.error(e); process.exit(1); });
