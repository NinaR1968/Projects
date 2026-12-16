// Page frame: screen header with the user menu, and the bottom nav.
import { callAsk, deleteAccount } from './api.js';
import { requireSession, signOut } from './auth.js';
import { icon } from './icons.js';
import { shoppingButton } from './shopping.js';
import {
  el, fatalCard, loadingIndicator, popover, stateCard,
} from './ui.js';

const NAV_ITEMS = [
  { key: 'daily', href: 'daily.html', label: 'עדכון יומי', icon: 'home', fillable: true },
  { key: 'training', href: 'training.html', label: 'תכנית אימונים', icon: 'dumbbell' },
  { key: 'nutrition', href: 'nutrition.html', label: 'תכנית תזונה', icon: 'utensils' },
  { key: 'progress', href: 'progress.html', label: 'דוחות', icon: 'chart' },
];

// A page with unsaved changes sets a guard. Leaving through the frame asks it first.
let leaveGuard = null;
export function setLeaveGuard(guard) {
  leaveGuard = guard;
}

export function leave(go) {
  if (leaveGuard) leaveGuard(go);
  else go();
}

// Set once the account is deleted, so a page with unsaved changes does not hold the browser back.
let deletingAccount = false;
export const isDeletingAccount = () => deletingAccount;

// ---- "Add to home screen" (M10) ----
// Chrome and Edge (Android, computer) offer an install prompt; the menu item shows only once it is offered.
// iPhone and iPad have no prompt: the item opens short steps instead. Once installed, the item is hidden.
let installPrompt = null;
const INSTALL_ITEM = '.menu-install';
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const canInstall = () => !isStandalone() && (installPrompt !== null || isIos());
const showInstallItem = () => {
  for (const item of document.querySelectorAll(INSTALL_ITEM)) item.hidden = !canInstall();
};
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  showInstallItem();
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  showInstallItem();
});

function iosInstallSteps() {
  const dialog = el('dialog', { class: 'leave-dialog', 'aria-labelledby': 'install-title' });
  dialog.addEventListener('close', () => dialog.remove());
  dialog.append(
    el('h2', { id: 'install-title' }, 'הוספה למסך הבית'),
    el('ol', { class: 'install-steps' },
      el('li', {}, 'בדפדפן Safari, לוחצים על כפתור השיתוף (ריבוע עם חץ למעלה), בתחתית המסך או בראשו.'),
      el('li', {}, 'בוחרים "הוספה למסך הבית". אם לא רואים, גוללים מטה ברשימה.'),
      el('li', {}, 'לוחצים "הוספה". האייקון של כושר ותזונה יופיע במסך הבית.')),
    el('button', { class: 'btn btn-primary', type: 'button', onClick: () => dialog.close() }, 'הבנתי'),
  );
  document.body.append(dialog);
  dialog.showModal();
}

async function install() {
  if (!installPrompt) {
    iosInstallSteps();
    return;
  }
  const prompt = installPrompt;
  installPrompt = null;
  await prompt.prompt();
  showInstallItem();
}

// Account deletion from the user menu (PRD feature 39). The function deletes only the signed-in user, by the token.
function askDeleteAccount() {
  const dialog = el('dialog', { class: 'leave-dialog', 'aria-labelledby': 'delete-title' });
  const errorBox = el('div');
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  const cancel = el('button', { class: 'btn btn-text', type: 'button', onClick: close }, 'ביטול');
  const confirm = el('button', { class: 'btn btn-danger', type: 'button' }, 'מחיקה לצמיתות');
  confirm.addEventListener('click', async () => {
    confirm.disabled = true;
    cancel.disabled = true;
    errorBox.replaceChildren(stateCard('info', 'המחיקה מתבצעת'));
    const res = await deleteAccount();
    if (res.ok) {
      deletingAccount = true;
      await signOut('local');
      location.replace('/?deleted=1'); // index.html would redirect and drop the query (cleanUrls)
      return;
    }
    confirm.disabled = false;
    cancel.disabled = false;
    errorBox.replaceChildren(stateCard('error', 'המחיקה לא הצליחה, ושום דבר לא נמחק. אפשר לנסות שוב.'));
  });
  // Escape closes, except while the deletion runs, so its result is always seen.
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (!confirm.disabled) close();
  });
  dialog.append(
    el('h2', { id: 'delete-title' }, 'למחוק את החשבון?'),
    // ADR-21: the identifying details go; the training data stays without them, for statistics only.
    el('p', {}, 'החשבון והפרטים המזהים שלך יימחקו: האימייל, השם ותאריך הלידה. ',
      'נתוני האימונים והדיווחים יישמרו בלי שום פרט מזהה, לסטטיסטיקה בלבד. ', el('strong', {}, 'אי אפשר לבטל את המחיקה.')),
    el('div', { class: 'stack' }, errorBox, confirm, cancel),
  );
  document.body.append(dialog);
  dialog.showModal();
  cancel.focus();
}

async function logOut() {
  await signOut();
  location.href = 'index.html';
}

// A link that goes through the guard, so the page can ask before it is left.
function guardedLink(props, ...children) {
  return el('a', {
    ...props,
    onClick: (e) => {
      if (!leaveGuard || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      leave(() => { location.href = props.href; });
    },
  }, ...children);
}

function bottomNav(active) {
  return el('nav', { class: 'bottom-nav', 'aria-label': 'ניווט ראשי' },
    el('ul', {}, NAV_ITEMS.map((item) => el('li', {},
      guardedLink({ href: item.href, 'aria-current': item.key === active ? 'page' : undefined },
        icon(item.icon, item.fillable ? 'fillable' : ''),
        item.label)))));
}

// greeting: an optional personal line under the title, such as "שלום נינה".
// isAdmin adds "דשבורד מנהל" (M9). It is hidden on a narrow screen by CSS: the admin screen is for a computer only.
// homeLink makes the logo a link to the daily update.
// shopping adds the shopping list cart next to the logo (M10).
function screenHeader(title, greeting, isAdmin, homeLink, shopping) {
  const userBtn = el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'תפריט משתמש' }, icon('user'));
  const menu = el('div', { class: 'popover user-menu' },
    guardedLink({ class: 'menu-item', href: 'profile.html' }, 'הנתונים שלי'),
    isAdmin ? guardedLink({ class: 'menu-item menu-admin', href: 'admin.html' }, 'דשבורד מנהל') : null,
    el('button', {
      class: 'menu-item menu-install', type: 'button', hidden: !canInstall(), onClick: install,
    }, 'הוספה למסך הבית'),
    el('button', { class: 'menu-item', type: 'button', onClick: () => leave(logOut) }, 'יציאה'),
    el('button', { class: 'menu-item menu-danger', type: 'button', onClick: askDeleteAccount }, 'מחיקת החשבון'));
  popover(userBtn, menu);
  // The menu closes when a dialog opens.
  for (const item of menu.querySelectorAll('.menu-danger, .menu-install')) {
    item.addEventListener('click', () => {
      menu.hidden = true;
      userBtn.setAttribute('aria-expanded', 'false');
    });
  }
  // The app logo takes the right-hand corner (there is no back arrow: the bottom nav moves between screens).
  // Where there is no bottom nav (the admin screen), the logo is a link back to the daily update.
  const logoImg = (alt) => el('img', { class: 'header-logo', src: 'images/logo.png', alt, width: '36', height: '36' });
  const logo = homeLink
    ? guardedLink({ class: 'header-logo-link', href: 'daily.html' }, logoImg('חזרה לעדכון היומי'))
    : logoImg('');
  const heading = greeting
    ? el('div', { class: 'screen-title' }, el('h1', {}, title), el('p', { class: 'greeting' }, greeting))
    : el('h1', {}, title);
  // M10: the shopping list cart sits next to the logo, on the daily update and the nutrition plan.
  if (shopping) {
    return el('header', { class: 'screen-header has-cart' },
      el('div', { class: 'header-start' }, logo, shoppingButton()), heading, userBtn, menu);
  }
  return el('header', { class: 'screen-header' }, logo, heading, userBtn, menu);
}

// Builds the frame and returns { main, profile, showNav }. Redirects when not signed in or with no profile.
// nav: false leaves out the bottom nav (the admin screen, which is not part of the user's flow).
export async function initPage({
  title, active, requireProfile = true, greet = false, nav = true, shopping = false,
}) {
  if (!(await requireSession())) return null;
  const app = document.getElementById('app');
  app.replaceChildren(loadingIndicator());
  const res = await callAsk('get_profile');
  if (!res.ok && res.error.code === 'unauthorized') {
    await logOut();
    return null;
  }
  const profile = res.ok ? res.data : null;
  if (res.ok && requireProfile && !profile) {
    location.replace('profile.html');
    return null;
  }
  const main = el('main', { id: 'main', tabindex: '-1' });
  const name = profile?.name?.trim();
  const greeting = greet && name ? `שלום ${name}` : null;
  app.replaceChildren(screenHeader(title, greeting, profile?.is_admin === true, !nav, shopping && Boolean(profile)), main);

  // The nav is shown only to a user who already has a profile (DESIGN, bottom nav).
  let navShown = false;
  const showNav = () => {
    if (navShown || !nav) return;
    navShown = true;
    document.body.classList.add('has-nav');
    app.append(bottomNav(active));
  };
  if (profile) showNav();

  if (!res.ok) {
    main.append(fatalCard(res.error.code));
    return null;
  }
  return { main, profile, showNav };
}
