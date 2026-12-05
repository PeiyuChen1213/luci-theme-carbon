'use strict';
'require view';
'require rpc';
'require ui';
'require request';
'require carbon.home as home';

/*
 * System → JDCloud Athena Settings. Settings are stored by the local luci.carbon_settings rpcd backend.
 */
const call = (method, params) => rpc.declare({ object: 'luci.carbon_settings', method: method, params: params, expect: { '': {} }, reject: true });
const setDefaultHome = call('set_default_home', [ 'enabled' ]);
const setDashboard = call('set_dashboard', [ 'action', 'hero', 'topology', 'sections', 'monitor', 'tiles', 'details' ]);
const setSimpleMenu = call('set_simple_menu', [ 'action', 'common', 'system' ]);
const setLogo = call('logo', [ 'action' ]);

/* Must match the rpcd backend and its ACL (the only file cgi-upload may write). */
const LOGO_UPLOAD = '/tmp/carbon-logo.upload';
const LOGO_MAX = 262144;
/* fixed path: this page also works while another theme is active */
const LOGO_DEFAULT = '/luci-static/carbon/router-logo.png';
const LOGO_TYPES = /^image\/(png|jpeg|gif|webp|svg\+xml)$/;
const LOGO_NAMES = /\.(png|jpe?g|gif|webp|svg)$/i;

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
	/* logo */
	logo_missing: N_('The uploaded file did not reach the router. Try again.'),
	logo_size: N_('The logo must be at most 256 KB.'),
	logo_type: N_('Unsupported file. Use a PNG, JPEG, WebP, GIF or SVG image.'),
	logo_unsafe: N_('This SVG contains scripts, event handlers, links or embedded documents and was rejected. Save it as a plain SVG or PNG.'),
	logo_denied: N_('Permission denied. Log out and back in once to refresh settings permissions, then retry.')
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

/* ---- custom logo: preview, upload (cgi-upload → rpcd validation), restore default ---- */
function logoSection(data) {
	let logoUrl = data.logo || '';
	const preview = E('img', { 'class': 'cb-logo-preview', 'alt': tr('Current logo') });
	const state = note();
	const input = E('input', {
		'type': 'file', 'id': 'carbon-logo-file', 'hidden': true,
		'accept': 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.svg',
		'change': () => {
			const file = input.files && input.files[0];
			input.value = '';
			if (!file) return;
			if (!LOGO_TYPES.test(file.type) && !LOGO_NAMES.test(file.name)) { state.textContent = message('logo_type'); return; }
			if (!file.size || file.size > LOGO_MAX) { state.textContent = message('logo_size'); return; }
			return apply(() => upload(file), tr('Logo saved.'));
		}
	});
	const uploadButton = E('button', { 'class': 'cbi-button cbi-button-action', 'click': () => input.click() }, tr('Upload logo…'));
	const resetButton = E('button', { 'class': 'cbi-button cbi-button-reset', 'click': () => apply(() => setLogo('reset'), tr('The default logo is restored.')) }, tr('Restore default'));

	const paint = () => {
		const src = logoUrl || LOGO_DEFAULT;
		preview.src = src;
		uploadButton.disabled = !writable();
		resetButton.disabled = !logoUrl || !writable();
		/* the rest of the page follows without a reload */
		document.querySelectorAll('.cb-brand-logo, .cb-hero-icon img').forEach((img) => {
			img.src = src;
			if (logoUrl) img.setAttribute('data-custom', ''); else img.removeAttribute('data-custom');
		});
		document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach((link) => {
			link.href = src;
			if (logoUrl) link.removeAttribute('type');
		});
	};
	async function upload(file) {
		const form = new FormData();
		form.append('sessionid', rpc.getSessionID());
		form.append('filename', LOGO_UPLOAD);
		form.append('filedata', file);
		const res = await request.post(L.env.cgi_base + '/cgi-upload', form, { timeout: 0 });
		if (res.status === 403) return { error: 'logo_denied' };
		if (!res.ok) throw new Error(res.statusText || ('HTTP ' + res.status));
		return setLogo('set');
	}
	async function apply(action, done) {
		uploadButton.disabled = resetButton.disabled = true;
		state.textContent = tr('Saving…');
		try {
			const result = await action();
			if (result.error) state.textContent = message(result.error);
			else { logoUrl = result.logo || ''; state.textContent = done; }
		}
		catch (e) { state.textContent = e.message; }
		paint();
	}
	paint();

	return row({
		title: tr('Logo'), status: state,
		tip: tr('Shown in the sidebar, on the login page, on the overview and as the browser icon. PNG, JPEG, WebP, GIF or SVG up to 256 KB; a square image of at least 128 × 128 pixels looks best. The logo is kept across firmware upgrades that keep settings.'),
		control: E('div', { 'class': 'cb-logo-row' }, [preview, E('div', { 'class': 'cb-logo-actions' }, [uploadButton, resetButton, input])])
	});
}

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
				state.textContent = /denied|forbidden|403|-32002|ubus code 6/i.test(String(e && e.message || e)) ? message('logo_denied') : e.message;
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
				state.textContent = /denied|forbidden|403|-32002|ubus code 6/i.test(String(e && e.message || e)) ? message('logo_denied') : e.message;
			}
			finally {
				openButton.disabled = !canOpen || !writable();
				resetButton.disabled = !custom || !writable();
			}
		}
	}, tr('Restore default'));
	const paintState = () => {
		state.textContent = !canOpen ? tr('Switch to Carbon theme to customize the simple menu.') :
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
		return E('div', { 'class': 'cbi-map cb-settings' }, [
			E('h2', {}, tr('JDCloud Athena Settings')),
			group(tr('Appearance'), [...(customHome ? [homeSection(data)] : []), logoSection(data)]),
			group(tr('Customize'), [dashboardSection(data), simpleMenuSection(data)])
		]);
	},
	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
