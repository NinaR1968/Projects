// Page frame: screen header with the user menu, and the bottom nav.
import { callAsk, deleteAccount } from './api.js';
import { requireSession, signOut } from './auth.js';
import { icon } from './icons.js';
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
    el('p', {}, 'החשבון וכל הנתונים שלך יימחקו: הפרופיל, התכניות, הדיווחים והדוחות. ', el('strong', {}, 'אי אפשר לבטל את המחיקה.')),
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
function screenHeader(title, onBack, greeting) {
  const userBtn = el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'תפריט משתמש' }, icon('user'));
  const menu = el('div', { class: 'popover user-menu' },
    guardedLink({ class: 'menu-item', href: 'profile.html' }, 'הנתונים שלי'),
    el('button', { class: 'menu-item', type: 'button', onClick: () => leave(logOut) }, 'יציאה'),
    el('button', { class: 'menu-item menu-danger', type: 'button', onClick: askDeleteAccount }, 'מחיקת החשבון'));
  popover(userBtn, menu);
  // The menu closes when the dialog opens.
  menu.querySelector('.menu-danger').addEventListener('click', () => {
    menu.hidden = true;
    userBtn.setAttribute('aria-expanded', 'false');
  });
  const back = onBack === null
    ? el('span')
    : el('button', {
      class: 'icon-btn',
      type: 'button',
      'aria-label': 'חזרה',
      onClick: onBack ?? (() => leave(() => {
        if (history.length > 1) history.back();
        else location.href = 'daily.html';
      })),
    }, icon('right'));
  const heading = greeting
    ? el('div', { class: 'screen-title' }, el('h1', {}, title), el('p', { class: 'greeting' }, greeting))
    : el('h1', {}, title);
  return el('header', { class: 'screen-header' }, back, heading, userBtn, menu);
}

// Builds the frame and returns { main, profile, showNav }. Redirects when not signed in or with no profile.
export async function initPage({
  title, active, requireProfile = true, onBack, greet = false,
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
  app.replaceChildren(screenHeader(title, onBack, greet && name ? `שלום ${name}` : null), main);

  // The nav is shown only to a user who already has a profile (DESIGN, bottom nav).
  let navShown = false;
  const showNav = () => {
    if (navShown) return;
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
