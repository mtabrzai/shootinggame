# Signed apps, ready to install

- `balloon-blitz-tv.apk` goes on the Fire TV
- `balloon-blitz-remote.apk` goes on the Android phone

Both devices must be on the same Wi-Fi. How to install them is in the [main README](../README.md#install).

These files are built by `scripts/build-apks.sh` on GitHub ("Build and test" workflow) and checked by
`tools/verify-apks.sh`. If Android refuses to install one over an older version, uninstall the old
version first: it was signed with a different key.
