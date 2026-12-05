'use strict';
/* Theme settings backend: homepage, dashboard, and simple menu. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SCRIPT = fs.readFileSync(path.join(__dirname, '..', 'root/usr/libexec/rpcd/luci.carbon_settings'), 'utf8');
const JSHN = path.join(__dirname, 'shell-stubs', 'jshn.sh');

function dashboardBackend(method = 'set_dashboard') {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'carbon-dash-'));
	const uciDir = path.join(dir, 'uci');
	const uciCommitted = path.join(dir, 'uci-committed');
	fs.mkdirSync(uciDir);
	fs.mkdirSync(uciCommitted);
	const body = SCRIPT
		.replace('. /usr/share/libubox/jshn.sh', `. "${JSHN}"`)
		.replace(/\ncase "\$1" in\n\tlist\)[\s\S]*$/, '\n');
	const lib = path.join(dir, 'backend.sh');
	const uciStub = `
uci_dir="${uciDir}"
uci_committed="${uciCommitted}"
carbon_config="${dir}/carbon.cfg"
uci() {
	[ "$1" = -q ] && shift
	case "$1" in
		get)
			[ -f "$uci_dir/$2" ] || return 1
			cat "$uci_dir/$2"
			;;
		set)
			_k=\${2%%=*}; _v=\${2#*=}
			if [ "\${UCI_FAIL_SET:-}" = 1 ] || [ "\${UCI_FAIL_SET:-}" = "$_k" ]; then return 1; fi
			printf '%s\\n' "$_v" > "$uci_dir/$_k"
			;;
		delete)
			if [ "\${UCI_FAIL_DELETE:-}" = 1 ] || [ "\${UCI_FAIL_DELETE:-}" = "$2" ]; then return 1; fi
			[ -f "$uci_dir/$2" ] || return 1
			rm -f "$uci_dir/$2" "$uci_dir/$2."*
			;;
		revert)
			printf '%s\\n' "$2" >> "$uci_dir/.reverts"
			rm -f "$uci_dir/$2" "$uci_dir/$2."*
			[ ! -f "$uci_committed/$2" ] || cp "$uci_committed/$2" "$uci_dir/"
			for _f in "$uci_committed/$2."*; do
				[ ! -f "$_f" ] || cp "$_f" "$uci_dir/"
			done
			;;
		commit)
			[ "\${UCI_FAIL_COMMIT:-0}" != 1 ] || return 1
			rm -f "$uci_committed/$2" "$uci_committed/$2."*
			[ ! -f "$uci_dir/$2" ] || cp "$uci_dir/$2" "$uci_committed/"
			for _f in "$uci_dir/$2."*; do
				[ ! -f "$_f" ] || cp "$_f" "$uci_committed/"
			done
			printf '%s\\n' "$2" >> "$uci_dir/.commits"
			;;
		*)
			return 1
			;;
	esac
}
`;
	fs.writeFileSync(lib, uciStub + body.replaceAll('/etc/config/carbon', '${carbon_config}') + '\n');
	const call = (payload, extraEnv = {}) => JSON.parse(execFileSync(process.env.CARBON_TEST_SH || 'sh', ['-c', `. "${lib}"; input='${JSON.stringify(payload).replace(/'/g, "'\\''")}'; ${method}`], {
		encoding: 'utf8',
		env: { ...process.env, ...extraEnv }
	}));
	const readUci = (k) => fs.existsSync(path.join(uciDir, k)) ? fs.readFileSync(path.join(uciDir, k), 'utf8').trim() : null;
	const isCustom = () => execFileSync(process.env.CARBON_TEST_SH || 'sh', ['-c', `. "${lib}"; dashboard_custom`], { encoding: 'utf8' }).trim();
	const reverts = () => {
		const p = path.join(uciDir, '.reverts');
		return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').trim().split('\n').filter(Boolean) : [];
	};
	return { dir, call, readUci, isCustom, reverts };
}

test('set_dashboard saves validated UCI options, supports empty sections via none, and resets cleanly', () => {
	const b = dashboardBackend();
	assert.equal(b.isCustom(), '0');

	const res = b.call({
		action: 'set',
		hero: '1',
		sections: 'tiles monitor details',
		monitor: 'traffic:auto traffic:br-lan resources',
		tiles: 'wifi temp',
		details: 'none'
	});
	assert.deepEqual(res, {
		dashboard_custom: true,
		hero: '1',
		sections: 'tiles monitor details',
		monitor: 'traffic:auto traffic:br-lan resources',
		tiles: 'wifi temp',
		details: 'none'
	});
	assert.equal(b.isCustom(), '1');
	assert.equal(b.readUci('carbon.dashboard'), 'dashboard');
	assert.equal(b.readUci('carbon.dashboard.hero'), '1');
	assert.equal(b.readUci('carbon.dashboard.sections'), 'tiles monitor details');
	assert.equal(b.readUci('carbon.dashboard.monitor'), 'traffic:auto traffic:br-lan resources');
	assert.equal(b.readUci('carbon.dashboard.tiles'), 'wifi temp');
	assert.equal(b.readUci('carbon.dashboard.details'), 'none');

	const reset = b.call({ action: 'reset' });
	assert.deepEqual(reset, { dashboard_custom: false });
	assert.equal(b.isCustom(), '0');
	assert.equal(b.readUci('carbon.dashboard'), null);
	assert.equal(b.readUci('carbon.dashboard.hero'), null);
});

test('set_dashboard rejects invalid tokens, duplicates, >4 traffic panels, unsafe names and all-empty layouts', () => {
	const b = dashboardBackend();
	const base = { action: 'set', hero: '1', sections: 'monitor tiles details', monitor: 'traffic:auto resources', tiles: 'devices', details: 'clients' };
	const invalid = [
		{ ...base, hero: '2' },
		{ ...base, sections: 'monitor tiles' },
		{ ...base, sections: 'monitor monitor details' },
		{ ...base, sections: 'monitor tiles bogus' },
		{ ...base, monitor: 'traffic:auto traffic:br-lan traffic:wan traffic:wg0 traffic:eth0' },
		{ ...base, monitor: 'resources resources' },
		{ ...base, monitor: 'traffic:bad/dev' },
		{ ...base, monitor: 'traffic:;rm' },
		{ ...base, monitor: 'traffic:auto\nrm' },
		{ ...base, monitor: 'traffic:' },
		{ ...base, monitor: 'unknown' },
		{ ...base, tiles: 'devices devices' },
		{ ...base, tiles: 'devices bogus' },
		{ ...base, details: 'clients clients' },
		{ ...base, details: 'clients bogus' },
		{ action: 'set', hero: '0', sections: 'monitor tiles details', monitor: 'none', tiles: 'none', details: 'none' },
		{ action: 'bogus' }
	];
	for (const payload of invalid) {
		assert.deepEqual(b.call(payload), { error: 'invalid_dashboard' }, JSON.stringify(payload));
	}
	assert.equal(b.isCustom(), '0');
});

test('set_dashboard validates topology flag and 4-section ordering while preserving 3-section compatibility', () => {
	const b = dashboardBackend();

	const res = b.call({
		action: 'set',
		hero: '1',
		topology: '1',
		sections: 'monitor topology tiles details',
		monitor: 'traffic:auto resources',
		tiles: 'devices',
		details: 'clients'
	});
	assert.deepEqual(res, {
		dashboard_custom: true,
		hero: '1',
		topology: '1',
		sections: 'monitor topology tiles details',
		monitor: 'traffic:auto resources',
		tiles: 'devices',
		details: 'clients'
	});
	assert.equal(b.readUci('carbon.dashboard.topology'), '1');
	assert.equal(b.readUci('carbon.dashboard.sections'), 'monitor topology tiles details');

	// Topology alone counts as an enabled panel
	const onlyTopo = b.call({
		action: 'set',
		hero: '0',
		topology: '1',
		sections: 'topology monitor tiles details',
		monitor: 'none',
		tiles: 'none',
		details: 'none'
	});
	assert.equal(onlyTopo.dashboard_custom, true);
	assert.equal(onlyTopo.topology, '1');

	// topology=0 is valid when another panel is enabled
	const topoOff = b.call({
		action: 'set',
		hero: '1',
		topology: '0',
		sections: 'topology monitor tiles details',
		monitor: 'none',
		tiles: 'none',
		details: 'none'
	});
	assert.equal(topoOff.dashboard_custom, true);
	assert.equal(topoOff.topology, '0');
	assert.equal(b.readUci('carbon.dashboard.topology'), '0');

	// Subsequent legacy 3-section call clears carbon.dashboard.topology and omits topology from reply
	const legacy = b.call({
		action: 'set',
		hero: '1',
		sections: 'monitor tiles details',
		monitor: 'resources',
		tiles: 'devices',
		details: 'none'
	});
	assert.deepEqual(legacy, {
		dashboard_custom: true,
		hero: '1',
		sections: 'monitor tiles details',
		monitor: 'resources',
		tiles: 'devices',
		details: 'none'
	});
	assert.equal('topology' in legacy, false);
	assert.equal(b.readUci('carbon.dashboard.topology'), null);

	// Extra whitespace in 4-section sections is normalized before saving
	const wsNorm = b.call({
		action: 'set',
		hero: '1',
		topology: '1',
		sections: '  monitor   topology  tiles   details  ',
		monitor: 'traffic:auto resources',
		tiles: 'devices',
		details: 'clients'
	});
	assert.equal(wsNorm.sections, 'monitor topology tiles details');
	assert.equal(b.readUci('carbon.dashboard.sections'), 'monitor topology tiles details');

	// Explicit topology: '' is accepted for legacy 3-section and clears carbon.dashboard.topology
	const emptyTopoLegacy = b.call({
		action: 'set',
		hero: '1',
		topology: '',
		sections: 'monitor tiles details',
		monitor: 'resources',
		tiles: 'devices',
		details: 'none'
	});
	assert.deepEqual(emptyTopoLegacy, {
		dashboard_custom: true,
		hero: '1',
		sections: 'monitor tiles details',
		monitor: 'resources',
		tiles: 'devices',
		details: 'none'
	});
	assert.equal('topology' in emptyTopoLegacy, false);
	assert.equal(b.readUci('carbon.dashboard.topology'), null);

	// action: 'reset' after saving topology: '1' deletes carbon.dashboard.topology
	b.call({
		action: 'set',
		hero: '1',
		topology: '1',
		sections: 'topology monitor tiles details',
		monitor: 'resources',
		tiles: 'devices',
		details: 'clients'
	});
	assert.equal(b.readUci('carbon.dashboard.topology'), '1');
	assert.deepEqual(b.call({ action: 'reset' }), { dashboard_custom: false });
	assert.equal(b.isCustom(), '0');
	assert.equal(b.readUci('carbon.dashboard'), null);
	assert.equal(b.readUci('carbon.dashboard.topology'), null);

	// Invalid topology / mismatched section count / duplicates / all-empty with topology=0 rejected
	const invalid = [
		{ action: 'set', hero: '1', topology: '2', sections: 'topology monitor tiles details', monitor: 'resources', tiles: 'none', details: 'none' },
		{ action: 'set', hero: '1', topology: ' ', sections: 'topology monitor tiles details', monitor: 'resources', tiles: 'none', details: 'none' },
		{ action: 'set', hero: '1', topology: '', sections: 'topology monitor tiles details', monitor: 'resources', tiles: 'none', details: 'none' },
		{ action: 'set', hero: '1', topology: '1', sections: 'monitor tiles details', monitor: 'resources', tiles: 'none', details: 'none' },
		{ action: 'set', hero: '1', topology: '0', sections: 'monitor tiles details', monitor: 'resources', tiles: 'none', details: 'none' },
		{ action: 'set', hero: '1', topology: '1', sections: 'topology topology tiles details', monitor: 'resources', tiles: 'none', details: 'none' },
		{ action: 'set', hero: '1', sections: 'topology monitor tiles details', monitor: 'resources', tiles: 'none', details: 'none' },
		{ action: 'set', hero: '0', topology: '0', sections: 'topology monitor tiles details', monitor: 'none', tiles: 'none', details: 'none' }
	];
	for (const payload of invalid)
		assert.deepEqual(b.call(payload), { error: 'invalid_dashboard' }, JSON.stringify(payload));
});

test('luci.carbon_settings list declares topology in set_dashboard RPC schema', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'carbon-list-'));
	try {
		const rpc = path.join(dir, 'luci.carbon_settings');
		fs.writeFileSync(rpc, SCRIPT.replace('. /usr/share/libubox/jshn.sh', `. "${JSHN}"`));
		const out = execFileSync(process.env.CARBON_TEST_SH || 'sh', [rpc, 'list'], { encoding: 'utf8' });
		const schema = JSON.parse(out);
		assert.deepEqual(schema.set_dashboard, {
			action: '',
			hero: '',
			topology: '',
			sections: '',
			monitor: '',
			tiles: '',
			details: ''
		});
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('set_dashboard reverts staged UCI changes when uci set, delete, or commit fails', () => {
	const b = dashboardBackend();

	// 1. uci commit failure on initial set reverts staged writes and leaves no partial state
	const failCommit = b.call({
		action: 'set',
		hero: '1',
		topology: '1',
		sections: 'topology monitor tiles details',
		monitor: 'resources',
		tiles: 'devices',
		details: 'clients'
	}, { UCI_FAIL_COMMIT: '1' });
	assert.deepEqual(failCommit, { error: 'state' });
	assert.deepEqual(b.reverts(), ['carbon.dashboard']);
	assert.equal(b.isCustom(), '0');
	assert.equal(b.readUci('carbon.dashboard'), null);
	assert.equal(b.readUci('carbon.dashboard.hero'), null);
	assert.equal(b.readUci('carbon.dashboard.topology'), null);

	// 2. Commit a valid baseline, then fail mid-write on uci set carbon.dashboard.topology
	const saved = b.call({
		action: 'set',
		hero: '1',
		topology: '1',
		sections: 'topology monitor tiles details',
		monitor: 'resources',
		tiles: 'devices',
		details: 'clients'
	});
	assert.equal(saved.dashboard_custom, true);

	const failSet = b.call({
		action: 'set',
		hero: '0',
		topology: '0',
		sections: 'details tiles monitor topology',
		monitor: 'none',
		tiles: 'wifi',
		details: 'none'
	}, { UCI_FAIL_SET: 'carbon.dashboard.topology' });
	assert.deepEqual(failSet, { error: 'state' });
	assert.deepEqual(b.reverts(), ['carbon.dashboard', 'carbon.dashboard']);
	assert.equal(b.readUci('carbon.dashboard.hero'), '1');
	assert.equal(b.readUci('carbon.dashboard.topology'), '1');
	assert.equal(b.readUci('carbon.dashboard.sections'), 'topology monitor tiles details');
	assert.equal(b.readUci('carbon.dashboard.monitor'), 'resources');

	// 3. Legacy 3-section write failing on uci delete carbon.dashboard.topology reverts cleanly
	const failDelete = b.call({
		action: 'set',
		hero: '0',
		sections: 'details tiles monitor',
		monitor: 'none',
		tiles: 'wifi',
		details: 'none'
	}, { UCI_FAIL_DELETE: 'carbon.dashboard.topology' });
	assert.deepEqual(failDelete, { error: 'state' });
	assert.deepEqual(b.reverts(), ['carbon.dashboard', 'carbon.dashboard', 'carbon.dashboard']);
	assert.equal(b.readUci('carbon.dashboard.hero'), '1');
	assert.equal(b.readUci('carbon.dashboard.topology'), '1');
	assert.equal(b.readUci('carbon.dashboard.sections'), 'topology monitor tiles details');

	// 4. uci commit failure during reset reverts deletion and preserves committed dashboard config
	const failReset = b.call({ action: 'reset' }, { UCI_FAIL_COMMIT: '1' });
	assert.deepEqual(failReset, { error: 'state' });
	assert.deepEqual(b.reverts(), ['carbon.dashboard', 'carbon.dashboard', 'carbon.dashboard', 'carbon.dashboard']);
	assert.equal(b.isCustom(), '1');
	assert.equal(b.readUci('carbon.dashboard.topology'), '1');
});

test('settings ACL grants write access to set_dashboard only under luci.carbon_settings', () => {
	const acl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'root/usr/share/rpcd/acl.d/luci-theme-carbon-settings.json'), 'utf8'))['luci-theme-carbon-settings'];
	assert.ok(acl.write.ubus['luci.carbon_settings'].includes('set_dashboard'));
	assert.equal(acl.read.ubus['luci.carbon_settings'].includes('set_dashboard'), false);
});

function simpleMenuBackend() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'carbon-menu-'));
	const uciDir = path.join(dir, 'uci');
	fs.mkdirSync(uciDir);
	const body = SCRIPT
		.replace('. /usr/share/libubox/jshn.sh', `. "${JSHN}"`)
		.replace(/\ncase "\$1" in\n\tlist\)[\s\S]*$/, '\n');
	const lib = path.join(dir, 'backend.sh');
	const uciStub = `
uci_dir="${uciDir}"
carbon_config="${dir}/carbon.cfg"
uci() {
	[ "$1" = -q ] && shift
	case "$1" in
		get)
			[ -f "$uci_dir/$2" ] || return 1
			cat "$uci_dir/$2"
			;;
		set)
			k=\${2%%=*}; v=\${2#*=}
			printf '%s\\n' "$v" > "$uci_dir/$k"
			;;
		delete)
			rm -f "$uci_dir/$2" "$uci_dir/$2."*
			;;
		commit)
			printf '%s\\n' "$2" >> "$uci_dir/.commits"
			;;
	esac
}
`;
	fs.writeFileSync(lib, uciStub + body.replaceAll('/etc/config/carbon', '${carbon_config}') + '\n');
	const call = (payload) => JSON.parse(execFileSync(process.env.CARBON_TEST_SH || 'sh', ['-c', `. "${lib}"; input='${JSON.stringify(payload).replace(/'/g, "'\\''")}'; set_simple_menu`], { encoding: 'utf8' }));
	const readUci = (k) => fs.existsSync(path.join(uciDir, k)) ? fs.readFileSync(path.join(uciDir, k), 'utf8').trim() : null;
	const isCustom = () => execFileSync(process.env.CARBON_TEST_SH || 'sh', ['-c', `. "${lib}"; simple_menu_custom`], { encoding: 'utf8' }).trim();
	return { dir, call, readUci, isCustom };
}

test('set_simple_menu saves validated UCI options, supports an empty group via none, and resets cleanly', () => {
	const b = simpleMenuBackend();
	assert.equal(b.isCustom(), '0');

	const res = b.call({
		action: 'set',
		common: 'status/overview network/network services/openclash network/dhcp',
		system: 'system/package-manager system/carbon-update system/reboot'
	});
	assert.deepEqual(res, {
		simple_menu_custom: true,
		common: 'status/overview network/network services/openclash network/dhcp',
		system: 'system/package-manager system/carbon-update system/reboot'
	});
	assert.equal(b.isCustom(), '1');
	assert.equal(b.readUci('carbon.simple_menu'), 'simple_menu');
	assert.equal(b.readUci('carbon.simple_menu.common'), 'status/overview network/network services/openclash network/dhcp');
	assert.equal(b.readUci('carbon.simple_menu.system'), 'system/package-manager system/carbon-update system/reboot');

	const singleGroup = b.call({
		action: 'set',
		common: 'status/overview docker services/v2rayA services/luci.app_1',
		system: 'none'
	});
	assert.deepEqual(singleGroup, {
		simple_menu_custom: true,
		common: 'status/overview docker services/v2rayA services/luci.app_1',
		system: 'none'
	});

	const reset = b.call({ action: 'reset' });
	assert.deepEqual(reset, { simple_menu_custom: false });
	assert.equal(b.isCustom(), '0');
	assert.equal(b.readUci('carbon.simple_menu'), null);
	assert.equal(b.readUci('carbon.simple_menu.common'), null);
});

test('set_simple_menu rejects invalid paths, logout, duplicates, >32 items, oversized payloads and all-empty menus', () => {
	const b = simpleMenuBackend();
	const tooMany = Array.from({ length: 33 }, (_, i) => `services/p${i}`).join(' ');
	const tooLong = Array.from({ length: 20 }, (_, i) => `services/${'a'.repeat(55)}${i}`).join(' ');
	const invalid = [
		{ action: 'set', common: 'none', system: 'none' },
		{ action: 'set', common: '', system: 'system/reboot' },
		{ action: 'set', common: 'status/overview', system: '' },
		{ action: 'set', common: 'logout', system: 'system/reboot' },
		{ action: 'set', common: 'logout/sub', system: 'system/reboot' },
		{ action: 'set', common: '../etc', system: 'system/reboot' },
		{ action: 'set', common: 'status/..', system: 'system/reboot' },
		{ action: 'set', common: '.hidden/page', system: 'system/reboot' },
		{ action: 'set', common: 'status/.hidden', system: 'system/reboot' },
		{ action: 'set', common: 'a/b/c', system: 'system/reboot' },
		{ action: 'set', common: 'status/overview none', system: 'system/reboot' },
		{ action: 'set', common: 'status/overview;rm', system: 'system/reboot' },
		{ action: 'set', common: 'status/overview\nrm', system: 'system/reboot' },
		{ action: 'set', common: 'status/overview status/overview', system: 'system/reboot' },
		{ action: 'set', common: 'status/overview', system: 'status/overview' },
		{ action: 'set', common: tooMany, system: 'none' },
		{ action: 'set', common: tooLong, system: 'none' },
		{ action: 'bogus', common: 'status/overview', system: 'none' }
	];
	for (const payload of invalid) {
		assert.deepEqual(b.call(payload), { error: 'invalid_simple_menu' }, JSON.stringify(payload));
	}
	assert.equal(b.isCustom(), '0');
});

test('settings ACL grants write access to set_simple_menu only under luci.carbon_settings', () => {
	const acl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'root/usr/share/rpcd/acl.d/luci-theme-carbon-settings.json'), 'utf8'))['luci-theme-carbon-settings'];
	assert.ok(acl.write.ubus['luci.carbon_settings'].includes('set_simple_menu'));
	assert.equal(acl.read.ubus['luci.carbon_settings'].includes('set_simple_menu'), false);
});

test('homepage preference defaults off, persists both states, rejects invalid input and rolls back a failed save', () => {
	const b = dashboardBackend('set_default_home');
	assert.equal(b.readUci('carbon.home.enabled'), null);
	assert.deepEqual(b.call({ enabled: '1' }), { default_home: true });
	assert.equal(b.readUci('carbon.home.enabled'), '1');
	assert.deepEqual(b.call({ enabled: '0' }), { default_home: false });
	assert.equal(b.readUci('carbon.home.enabled'), '0');
	for (const enabled of ['', 'yes', '2', '1; reboot']) {
		assert.deepEqual(b.call({ enabled }), { error: 'invalid_home' });
		assert.equal(b.readUci('carbon.home.enabled'), '0');
	}
	assert.deepEqual(b.call({ enabled: '1' }, { UCI_FAIL_COMMIT: '1' }), { error: 'state' });
	assert.equal(b.readUci('carbon.home.enabled'), '0');
	assert.deepEqual(b.reverts(), ['carbon.home']);
});

test('homepage preference writes require the existing Carbon settings write ACL', () => {
	const acl = JSON.parse(fs.readFileSync('root/usr/share/rpcd/acl.d/luci-theme-carbon-settings.json', 'utf8'))['luci-theme-carbon-settings'];
	assert.ok(acl.write.ubus['luci.carbon_settings'].includes('set_default_home'));
	assert.ok(!acl.read.ubus['luci.carbon_settings'].includes('set_default_home'));
});
