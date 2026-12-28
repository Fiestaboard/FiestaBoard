# fiestaboard

## 10.4.0

### Minor Changes

- [#2758](https://github.com/Fiestaboard/FiestaBoard/pull/2758) [`b647098`](https://github.com/Fiestaboard/FiestaBoard/commit/b647098f209e13a89f3faabfa2ae577cf791eefc) Thanks [@jeffredodd](https://github.com/jeffredodd)! - On a white board, the page editor now shows white and black the way the board does: its colour tiles, the Colors and Formatting pickers, and the drawing swatches all match the preview. Picking black on a white board still stores `{{white}}`, because that is what makes the board show black. How a display draws its colours now comes from its device model (FiestaUI's `appearance.tileColors`), so the Vestaboard and FiestaPanel output plugins say it themselves.

- [#2722](https://github.com/Fiestaboard/FiestaBoard/pull/2722) [`c30098d`](https://github.com/Fiestaboard/FiestaBoard/commit/c30098d9e0a922bfdda303c2d6a8a300905f8ae4) Thanks [@omarpr](https://github.com/omarpr)! - Added the BUSY Bar community display plugin to the Marketplace.

- [#2551](https://github.com/Fiestaboard/FiestaBoard/pull/2551) [`a3ecf00`](https://github.com/Fiestaboard/FiestaBoard/commit/a3ecf0079fd96ebcdb8d1ba53ac919ddc75da6bb) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Settings → System now offers a Stable, Beta and Alpha preview release-channel chooser that shows each channel's published version. Picking a channel never installs anything until you confirm; upgrading to FiestaBoard 11 asks for explicit confirmation and takes a required automatic backup first, and returning to an older channel restores the matching pre-upgrade backup. Update checks stay isolated per channel.

### Patch Changes

- [#2672](https://github.com/Fiestaboard/FiestaBoard/pull/2672) [`47bc039`](https://github.com/Fiestaboard/FiestaBoard/commit/47bc0397bda9f53441a4091cba34de8635138224) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Update the web routing dependencies together to a patched, compatible release.

- [#2669](https://github.com/Fiestaboard/FiestaBoard/pull/2669) [`e9c51ff`](https://github.com/Fiestaboard/FiestaBoard/commit/e9c51ff0b46c0db9c56dc4852a72e461fb32b380) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Link to the overridden page or collection on Home while a temporary override is active.

- [#2438](https://github.com/Fiestaboard/FiestaBoard/pull/2438) [`808913a`](https://github.com/Fiestaboard/FiestaBoard/commit/808913a4219f826eea3bab9eac35c8f332df084b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - MQTT's `current_page` sensor now reports the page the board is actually showing (including scheduled, collection, override and silence pages) and publishes as soon as the page changes, instead of reporting the manually selected page.

- [#2472](https://github.com/Fiestaboard/FiestaBoard/pull/2472) [`9101893`](https://github.com/Fiestaboard/FiestaBoard/commit/91018934a676b4d9b1ce7fee622ece1bd5f3d603) Thanks [@roblesi](https://github.com/roblesi)! - Docker Compose no longer fails with "env file .env not found" on a fresh install: the `.env` file is now optional, and an unset `FIESTAUPDATER_TOKEN` no longer prints a warning.

- [#2671](https://github.com/Fiestaboard/FiestaBoard/pull/2671) [`ea4833f`](https://github.com/Fiestaboard/FiestaBoard/commit/ea4833fc33426e4c0b2d079a2f1a25aad97847cd) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Keep note-array preview size controls separate from page selection in the board page picker.

- [#2670](https://github.com/Fiestaboard/FiestaBoard/pull/2670) [`184b25d`](https://github.com/Fiestaboard/FiestaBoard/commit/184b25de95e32c3293a953fcd8116d6f09c11f38) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Show an error and retry action when saved pages cannot be loaded instead of showing an empty library.

- [#2673](https://github.com/Fiestaboard/FiestaBoard/pull/2673) [`5f85a1a`](https://github.com/Fiestaboard/FiestaBoard/commit/5f85a1a3b13b02586ad0e52d01c495bcde188029) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Update the web build tooling to patched versions without changing application dependencies.

- [#2719](https://github.com/Fiestaboard/FiestaBoard/pull/2719) [`20d8aae`](https://github.com/Fiestaboard/FiestaBoard/commit/20d8aae0b124f40d8ac880ceb602db0706cda48c) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Update the web dependency lockfile to use patched versions of semver.

- [#2714](https://github.com/Fiestaboard/FiestaBoard/pull/2714) [`31261b5`](https://github.com/Fiestaboard/FiestaBoard/commit/31261b58eca5de75d62c3467121aea280aab2929) Thanks [@roblesi](https://github.com/roblesi)! - The Windows install script (`scripts/install.ps1`) now runs in Windows PowerShell 5.1 and uses the right project folder, and the setup guides give PowerShell commands for Windows.

## 10.3.3

### Patch Changes

- [#2428](https://github.com/Fiestaboard/FiestaBoard/pull/2428) [`51f4d33`](https://github.com/Fiestaboard/FiestaBoard/commit/51f4d333c93c54e7717809eb32a4c3578134b1ee) Thanks [@fiestaboard-ci-bot](https://github.com/apps/fiestaboard-ci-bot)! - Upgrade the FiestaUI design system (`@fiestaboard/ui`) to v8.16.0.
