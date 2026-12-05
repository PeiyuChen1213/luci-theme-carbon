'use strict';
'require view';
'require rpc';
'require ui';
'require carbon.home as home';

/*
 * System → JDCloud Athena Settings. Settings are stored by the local luci.carbon_settings rpcd backend.
 */
const call = (method, params) => rpc.declare({ object: 'luci.carbon_settings', method: method, params: params, expect: { '': {} }, reject: true });
const setDefaultHome = call('set_default_home', [ 'enabled' ]);
const setDashboard = call('set_dashboard', [ 'action', 'hero', 'topology', 'sections', 'monitor', 'tiles', 'details' ]);
const setSimpleMenu = call('set_simple_menu', [ 'action', 'common', 'system' ]);

/* Theme strings: Carbon's bundled catalogue when the theme is active, otherwise
   LuCI's (luci-i18n-carbon-* packages built from po/). */
const N_ = s => s;
const tr = (s, ...args) => (window.Carbon && typeof window.Carbon.t === 'function') ?
	window.Carbon.t(s, ...args) : (args.length ? _(s).format(...args) : _(s));
/* backend error codes → messages */
const errors = {
	invalid_home: N_('Invalid homepage setting.'),
	invalid_dashboard: N_('Invalid dashboard layout.'),
	invalid_simple_menu: N_('Invalid simple menu configuration.'),
};
const message = code => errors[code] ? tr(errors[code]) : String(code || '');
const writable = () => L.hasViewPermission();

/* LuCI's E() renders a null array item as the text "null": never pass one */
/* Settings are grouped like a system preferences pane: a small heading over a
   card of rows. Each row is a title (with an optional "?" tip holding the long
   explanation), one short status line, and its controls on the right. */
const group = (title, rows) => E('div', { 'class': 'cb-set-group' }, [
	E('h3', { 'class': 'cb-set-heading' }, [title]),
	E('div', { 'class': 'cb-set-card' }, rows)
]);
const note = () => E('p', { 'class': 'cb-settings-note cb-set-sub', 'role': 'status', 'aria-live': 'polite' });
function row({ title, labelFor, tip, status, control, extra, cls }) {
	const heading = E('h3', {}, [labelFor ? E('label', { 'for': labelFor }, [title]) : title].concat(tip ? [hint(tip)] : []));
	return E('section', { 'class': 'cbi-section cb-set-row' + (cls ? ' ' + cls : '') }, [
		E('div', { 'class': 'cb-set-label' }, [heading].concat(status ? [status] : []))
	].concat(control ? [E('div', { 'class': 'cb-set-control' }, [control])] : [], extra || []));
}
/* a collapsible row (release notes, installation log) */
/* "?" toggletip: hover or keyboard focus shows the text, a click or tap pins it,
   Esc or a click elsewhere closes it. Keeps long explanations off the page. */
let hintSeq = 0;
function hint(text) {
	const id = 'cb-hint-' + (++hintSeq);
	let wrap = null;
	const outside = (e) => { if (!wrap.contains(e.target)) setOpen(false); };
	const setOpen = (on) => {
		wrap.classList.toggle('open', on);
		button.setAttribute('aria-expanded', on ? 'true' : 'false');
		if (on) document.addEventListener('pointerdown', outside, true);
		else document.removeEventListener('pointerdown', outside, true);
	};
	const button = E('button', {
		'type': 'button', 'class': 'cb-hint-btn', 'aria-label': tr('About this setting'),
		'aria-describedby': id, 'aria-expanded': 'false',
		'click': () => setOpen(!wrap.classList.contains('open')),
		'keydown': (e) => { if (e.key === 'Escape') setOpen(false); }
	}, ['?']);
	wrap = E('span', { 'class': 'cb-hint' }, [button, E('span', { 'class': 'cb-hint-bubble', 'id': id, 'role': 'tooltip' }, [text])]);
	return wrap;
}
const actions = (children) => E('div', { 'class': 'cb-settings-actions' }, children);

/* The stock overview already contains Carbon; offer an override only when
 * the firmware actually selects another page as its home. */
function homeSection(data) {
	let enabled = data.default_home === true;
	const state = note();
	const input = E('input', {
		'type': 'checkbox', 'id': 'carbon-default-home',
		'change': async () => {
			if (!writable() || input.disabled) return;
			const next = input.checked;
			input.disabled = true;
			state.textContent = tr('Saving…');
			try {
				const result = await setDefaultHome(next ? '1' : '0');
				if (result.error) state.textContent = message(result.error);
				else { enabled = result.default_home === true; state.textContent = tr('Saved.'); }
			}
			catch (e) { state.textContent = e.message; }
			finally { input.checked = enabled; input.disabled = !writable(); }
		}
	});
	input.checked = enabled;
	input.disabled = !writable();
	return row({
		title: tr('Use Carbon as the homepage'), labelFor: 'carbon-default-home', status: state,
		tip: tr('Off keeps the firmware homepage. On opens the overview with Carbon. The logo always opens the Carbon overview.'),
		control: E('span', { 'class': 'cbi-checkbox' }, [input])
	});
}

function dashboardSection(data) {
	let custom = !!data.dashboard_custom;
	const state = note();
	const openLink = E('a', {
		'class': 'cbi-button cbi-button-action',
		'href': (typeof L.url === 'function' ? L.url('admin', 'status', 'overview') : '#') + '#customize'
	}, tr('Customize on Overview'));
	const resetButton = E('button', {
		'type': 'button',
		'class': 'cbi-button cbi-button-reset',
		'click': async () => {
			resetButton.disabled = true;
			state.textContent = tr('Saving…');
			try {
				const result = await setDashboard('reset', '', '', '', '', '', '');
				if (result && result.error) state.textContent = message(result.error);
				else { custom = false; state.textContent = tr('Default dashboard layout restored.'); }
			}
			catch (e) {
				state.textContent = e.message;
			}
			finally { resetButton.disabled = !custom || !writable(); }
		}
	}, tr('Restore default'));
	state.textContent = custom ? tr('Using a custom dashboard layout.') : tr('Using the default dashboard layout.');
	resetButton.disabled = !custom || !writable();
	return row({
		title: tr('Dashboard layout'), status: state,
		tip: tr('Choose which panels appear on Overview and arrange them in sections. Saved on this router across devices and firmware upgrades.'),
		control: actions([openLink, resetButton])
	});
}

function simpleMenuSection(data) {
	let custom = !!data.simple_menu_custom;
	const canOpen = !!(window.Carbon && typeof window.Carbon.openSimpleMenuCustomizer === 'function');
	const state = note();
	const openButton = E('button', {
		'type': 'button',
		'class': 'cbi-button cbi-button-action',
		'click': () => {
			if (window.Carbon && typeof window.Carbon.openSimpleMenuCustomizer === 'function')
				window.Carbon.openSimpleMenuCustomizer(openButton);
		}
	}, tr('Customize simple menu'));
	const resetButton = E('button', {
		'type': 'button',
		'class': 'cbi-button cbi-button-reset',
		'click': async () => {
			openButton.disabled = resetButton.disabled = true;
			state.textContent = tr('Saving…');
			try {
				const result = await setSimpleMenu('reset', '', '');
				if (result && result.error) state.textContent = message(result.error);
				else {
					custom = false;
					if (window.Carbon && typeof window.Carbon.setSimpleMenuAttr === 'function')
						window.Carbon.setSimpleMenuAttr('');
					state.textContent = tr('Default simple menu restored.');
				}
			}
			catch (e) {
				state.textContent = e.message;
			}
			finally {
				openButton.disabled = !canOpen || !writable();
				resetButton.disabled = !custom || !writable();
			}
		}
	}, tr('Restore default'));
	const paintState = () => {
		state.textContent = !canOpen ? tr('Switch to JDCloud Athena theme to customize the simple menu.') :
			(custom ? tr('Using a custom simple menu.') : tr('Using the default simple menu.'));
		openButton.disabled = !canOpen || !writable();
		resetButton.disabled = !custom || !writable();
	};
	if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
		document.addEventListener('carbon:simple-menu-change', (e) => {
			custom = !!(e && e.detail && e.detail.custom);
			paintState();
		});
	}
	paintState();
	return row({
		title: tr('Simple menu'), status: state,
		tip: tr('Choose which pages appear in the Simple sidebar and arrange their order. Saved on this router across devices and firmware upgrades.'),
		control: actions([openButton, resetButton])
	});
}

return view.extend({
	load() {
		return Promise.all([call('settings'), ui.menu.load().catch(() => null)]).then(([data, tree]) =>
			Object.assign({}, data, { home_info: home.inspect(tree) }));
	},
	render(data) {
		const customHome = data.home_info?.hasOverview && data.home_info.path && data.home_info.path !== 'admin/status/overview';
		const groups = [];
		if (customHome) groups.push(group(tr('Appearance'), [homeSection(data)]));
		groups.push(group(tr('Customize'), [dashboardSection(data), simpleMenuSection(data)]));
		return E('div', { 'class': 'cbi-map cb-settings' }, [E('h2', {}, tr('JDCloud Athena Settings')), ...groups]);
	},
	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
