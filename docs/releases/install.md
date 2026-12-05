## English

### Install

| Firmware | Package manager | File |
|---|---|---|
| OpenWrt / ImmortalWrt 23.05, 24.10 | opkg | `luci-theme-carbon_*_all.ipk` |
| OpenWrt / ImmortalWrt 25.x, snapshot | apk | `luci-theme-carbon-*.apk` (signed) |
| Any of the above | apk or opkg | `carbon-install.sh` |

**Install script.** Run on the router. It installs the signed APK or the IPK through apk/opkg, with no key import needed:

```sh
curl -fsSL -o /tmp/carbon-install.sh https://github.com/@REPOSITORY@/releases/latest/download/carbon-install.sh && sh /tmp/carbon-install.sh
```

Or, use `wget`.

```sh
wget -O /tmp/carbon-install.sh https://github.com/@REPOSITORY@/releases/latest/download/carbon-install.sh && sh /tmp/carbon-install.sh
```

Add `--trust-key` to also trust Carbon's key for LuCI package uploads, or `--files` to only copy the files.

**Upload in LuCI (opkg, 23.05 / 24.10).** Upload `luci-theme-carbon_*_all.ipk` in System → Software → Upload Package, or install it over SSH with `opkg install`. The same `.ipk` works on both OpenWrt / ImmortalWrt 23.05 and 24.10.

**Upload in LuCI (apk).** Import the attached `carbon-apk.pem` once in System → Administration → Repo Public Keys, then upload the APK in System → Software. The attached `APK-INSTALL.md` covers firmware without that page.

**Theme settings.** System → JDCloud Athena Settings contains logo, homepage and layout preferences. Install future releases from this project’s release assets.
