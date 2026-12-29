# fiestaboard

## 10.4.1

### Patch Changes

- [#2761](https://github.com/Fiestaboard/FiestaBoard/pull/2761) [`4fa1d02`](https://github.com/Fiestaboard/FiestaBoard/commit/4fa1d020395229bb5d56a96475c4756b669a93fa) Thanks [@jeffredodd](https://github.com/jeffredodd)! - FiestaBot now always asks before installing or updating plugins, restarting or updating FiestaBoard, disconnecting Wi-Fi, changing the update channel, update schedule or TV kiosk, recreating a plugin's demo page, or changing where a stored key is sent, whatever the approval mode. It only runs an approved action it actually paused on, and an approval lapses after 30 minutes or a restart. FiestaBot no longer installs plugins from a Git URL (use Integrations → Add from Git). A stored key never follows a new address: pointing a plugin, board, display or the MQTT broker somewhere new through FiestaBot or an MCP client is refused until you make the change in Settings with the key, and an AI provider moved to a new address is saved without its key. External MCP clients now see `install_plugin`, `update_plugin` and `update_all_plugins` as destructive, so they may ask before running them. With sign-in turned off, a configured API token now also protects the AI chat for other apps and websites; FiestaBot in the FiestaBoard web app keeps working.

- [#2759](https://github.com/Fiestaboard/FiestaBoard/pull/2759) [`69a8934`](https://github.com/Fiestaboard/FiestaBoard/commit/69a8934c7a1090ed89c789b1e7652ed9347c67f6) Thanks [@fiestaboard-ci-bot](https://github.com/apps/fiestaboard-ci-bot)! - View switches, color pickers and labels now use the shared FiestaUI controls, so they look the same on every screen and work better with the keyboard and screen readers.

- [#2763](https://github.com/Fiestaboard/FiestaBoard/pull/2763) [`1d736e1`](https://github.com/Fiestaboard/FiestaBoard/commit/1d736e18974cfe8b67a992497fa858c1bb48acc9) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Formulas now have firm limits on how much text they can build and how much work they can do, so a single page can no longer stall the hub.

- [#2767](https://github.com/Fiestaboard/FiestaBoard/pull/2767) [`7d43bea`](https://github.com/Fiestaboard/FiestaBoard/commit/7d43beaa301b54e02f528ba84475fa52f831e481) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Setting up a bundled display plugin now checks for an update immediately when plugin auto-updates are on. You can still set up the display offline using the bundled copy.

- [#2766](https://github.com/Fiestaboard/FiestaBoard/pull/2766) [`a7aefa9`](https://github.com/Fiestaboard/FiestaBoard/commit/a7aefa9ff0cd75820b1a5e30e566cef0eed64400) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Find my Pixoo now accepts a manually entered IPv4 address or a subnet of /24 or smaller on home networks that use public IP addresses. Discovery also waits longer for slow Pixoos to reply.

- [#2760](https://github.com/Fiestaboard/FiestaBoard/pull/2760) [`cfb00fd`](https://github.com/Fiestaboard/FiestaBoard/commit/cfb00fd5ec40ec89ed41e2c35794105f43f73c2e) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Improve plugin configuration masking and preserve existing values when saving masked settings.

- [#2760](https://github.com/Fiestaboard/FiestaBoard/pull/2760) [`cfb00fd`](https://github.com/Fiestaboard/FiestaBoard/commit/cfb00fd5ec40ec89ed41e2c35794105f43f73c2e) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Keep AI provider header values and manifest-declared plugin secrets private in settings responses and assistant exports, while saving and testing with masked values keeps working.

- [#2720](https://github.com/Fiestaboard/FiestaBoard/pull/2720) [`f3e81df`](https://github.com/Fiestaboard/FiestaBoard/commit/f3e81dfc69a865b997b6a41c42fb9c53a8a20323) Thanks [@dependabot](https://github.com/apps/dependabot)! - Updated the Python packages FiestaBoard ships with to their latest releases.

- [#2762](https://github.com/Fiestaboard/FiestaBoard/pull/2762) [`a193371`](https://github.com/Fiestaboard/FiestaBoard/commit/a1933713fa45a8853e5e6c3ee31f1dc270127a8b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The API now checks the hostname and browser origin of every request. By default it only logs requests from undeclared addresses, at most once an hour each, with the setting that would allow them; boards reached by a machine name such as `raspberrypi.local` will see these warnings until that name is added to `FIESTABOARD_ALLOWED_HOSTS`. Set `FIESTABOARD_REQUEST_ADDRESS_POLICY=enforce` to refuse such requests.

- [#2753](https://github.com/Fiestaboard/FiestaBoard/pull/2753) [`557075e`](https://github.com/Fiestaboard/FiestaBoard/commit/557075e00b8b86dad87c1f1abadb8efead4391a9) Thanks [@dependabot](https://github.com/apps/dependabot)! - Updated the packages the web interface is built with to their latest releases.

- [#2764](https://github.com/Fiestaboard/FiestaBoard/pull/2764) [`944d087`](https://github.com/Fiestaboard/FiestaBoard/commit/944d0876294d4e4f181bdd891c06ed6aab52323f) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Update web build packages that had known security problems.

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
