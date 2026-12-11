import type { BrowserProfiles } from '../../browser-tabs/profiles.ts';
import type { SiteRule } from '../../browser-tabs/site-rules.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { createPicker } from '../picker/picker.ts';
import type { SettingsPart } from '../settings/settings-section.ts';
import { newerState } from './tab-display.ts';

/** What a rule's row says under its site: the profile its links open in. */
function siteRuleText(rule: SiteRule, profiles: BrowserProfiles): string {
  const name =
    profiles.profiles.find(({ id }) => id === rule.profile)?.name ??
    rule.profile;
  return `Opens in ${name}`;
}

/**
 * A rule's row: the site, the profile it opens in, and **Remove**. It looks
 * like a row of Site permissions on purpose, so it borrows its classes.
 */
function ruleRow(
  rule: SiteRule,
  profiles: BrowserProfiles,
  onRemove: () => void,
): HTMLLIElement {
  const remove = button('Remove', onRemove, { className: 'quiet small' });
  remove.setAttribute('aria-label', `Remove ${rule.site}`);
  return el(
    'li',
    {},
    el(
      'span',
      { className: 'settings-site-permission' },
      el('span', { className: 'settings-site-name', textContent: rule.site }),
      el('span', {
        className: 'settings-site-answers',
        textContent: siteRuleText(rule, profiles),
      }),
    ),
    remove,
  );
}

/** The field, profile picker and **Add** that make a rule. */
function addForm() {
  const site = el('input', {
    type: 'text',
    id: 'browser-rule-site',
    className: 'field',
    placeholder: 'Site, like *.contoso.com',
    autocomplete: 'off',
    spellcheck: false,
    disabled: true,
  });
  const picker = createPicker({ className: 'field' });
  picker.id = 'browser-rule-profile';
  picker.setAttribute('aria-label', 'Profile for the site');
  picker.disabled = true;
  const add = el('button', {
    type: 'submit',
    textContent: 'Add',
    disabled: true,
  });
  const form = el(
    'form',
    { className: 'settings-field' },
    el('label', { htmlFor: site.id, textContent: 'Open' }),
    site,
    // Kept together, so a narrow window wraps them under the site as one.
    el(
      'span',
      { className: 'settings-field' },
      el('span', { textContent: 'in' }),
      picker,
      add,
    ),
  );
  return { form, site, picker, add };
}

/**
 * Settings > Browser's site rules for links from other apps: each site
 * sent to a profile, with **Remove**, and a site field, a profile picker
 * and **Add** for a new one (an existing site's rule is replaced). Links no
 * rule covers open in the profile used last. Follows changes from the
 * profile menu and other windows; a row being pressed is not redrawn.
 */
export function mountOutsideLinksSetting(
  root: HTMLElement,
  api: Pick<
    AriadneBridge,
    'getBrowserProfiles' | 'onBrowserProfiles' | 'browserProfileAction'
  >,
): SettingsPart {
  let state: BrowserProfiles | undefined;
  const heading = el('h3', {
    className: 'settings-subhead',
    textContent: 'Links from other apps',
    tabIndex: -1,
  });
  const list = el('ul', { className: 'settings-site-permissions' });
  list.setAttribute('aria-label', 'Site rules');
  const { form, site, picker, add } = addForm();
  const message = el('p', { className: 'settings-browser-error' });
  message.setAttribute('role', 'alert');
  message.hidden = true;
  root.append(
    heading,
    el('p', {
      className: 'settings-intro',
      textContent:
        'Links you click in other apps open in the profile you used last. To always open a site in one profile, add it here: *.contoso.com covers contoso.com and every address that ends in .contoso.com.',
    }),
    list,
    form,
    message,
  );

  const fail = (error: unknown) => {
    message.textContent = errorText(error);
    message.hidden = false;
  };

  function remove(rule: string): void {
    message.hidden = true;
    // The row goes once main answers: keep the keyboard in the part.
    heading.focus();
    api
      .browserProfileAction({ type: 'remove-site-rule', site: rule })
      .catch(fail);
  }

  function render(): void {
    if (!state) return;
    const profiles = state;
    picker.setChoices(
      profiles.profiles.map(({ id, name }) => ({ value: id, text: name })),
    );
    site.disabled = picker.disabled = add.disabled = false;
    // A Remove being pressed stays: redraw only once focus left the list.
    if (list.contains(document.activeElement)) return;
    list.replaceChildren(
      ...profiles.siteRules.map((rule) =>
        ruleRow(rule, profiles, () => remove(rule.site)),
      ),
    );
    list.hidden = profiles.siteRules.length === 0;
  }
  list.addEventListener('focusout', (event) => {
    if (!list.contains(event.relatedTarget as Node | null)) render();
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = site.value;
    if (!text.trim()) {
      site.focus();
      return;
    }
    message.hidden = true;
    api
      .browserProfileAction({
        type: 'site-rule',
        site: text,
        profile: picker.value,
      })
      .then(() => {
        // Typed on meanwhile: that is the next rule, keep it.
        if (site.value === text) site.value = '';
      }, fail);
  });
  site.addEventListener('input', () => {
    message.hidden = true;
  });

  const take = (next: BrowserProfiles) => {
    state = newerState(state, next);
    render();
  };
  api.onBrowserProfiles(take);
  return {
    show: () => void api.getBrowserProfiles().then(take, fail),
  };
}
