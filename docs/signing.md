# Signing and notarizing the Mac apps

With an Apple Developer account, the GitHub build signs **Church Dashboard** and **Church
Dashboard Display** with your Developer ID and has Apple notarize them. They then open with a
double-click on any Mac: no "Open Anyway" in Privacy & Security, and in-app updates stay signed.

Everything is set up once, on your own Mac, and stored as encrypted GitHub secrets. Never paste
a certificate, password or key into a chat, an issue or a file in the repository.

## 1. Create a Developer ID Application certificate

Only the account holder of the Apple Developer team can do this.

1. Open **Xcode** → **Settings** → **Accounts**, select your Apple ID and team, click
   **Manage Certificates…**, then **+** → **Developer ID Application**.
2. Open **Keychain Access** → **login** keychain → **My Certificates**. Right-click
   **Developer ID Application: <your name> (<TEAM ID>)** → **Export…**, save as
   `DeveloperID.p12`, and choose a strong password.

(No Xcode? Create it at developer.apple.com → Certificates, IDs & Profiles → **+** →
Developer ID Application, using a certificate signing request from Keychain Access →
Certificate Assistant → Request a Certificate From a Certificate Authority.)

## 2. Create an App Store Connect API key for notarization

1. Go to appstoreconnect.apple.com → **Users and Access** → **Integrations** →
   **App Store Connect API** → **Team Keys** → **+**.
2. Name it `Church Dashboard notarization`, access **Developer**, and click **Generate**.
3. **Download** the key (`AuthKey_XXXXXXXXXX.p8`); Apple lets you download it only once.
   Note the **Key ID** next to it and the **Issuer ID** above the list.

## 3. Add the GitHub secrets

In the repository on GitHub: **Settings** → **Secrets and variables** → **Actions** →
**New repository secret**. Add these five:

| Secret | Value |
|---|---|
| `MACOS_CERTIFICATE` | the .p12, base64-encoded (command below) |
| `MACOS_CERTIFICATE_PASSWORD` | the password you chose when exporting |
| `NOTARY_API_KEY` | the whole text of the `AuthKey_….p8` file |
| `NOTARY_KEY_ID` | the Key ID |
| `NOTARY_ISSUER_ID` | the Issuer ID |

To copy the certificate in base64 form to the clipboard (in Terminal, in the folder with the file):

```bash
base64 -i DeveloperID.p12 | pbcopy
```

To copy the key's text:

```bash
pbcopy < AuthKey_XXXXXXXXXX.p8
```

Then delete `DeveloperID.p12` (it stays in your keychain) and keep the `.p8` somewhere safe.

## 4. Build

The next push to `develop` (or **Actions** → **macOS app** → **Run workflow**) builds signed,
notarized apps. In the build log, **Import Developer ID certificate** shows "Signing as:
Developer ID Application: …", and **Build app and disk image** ends with a Gatekeeper check
that says "accepted, source=Notarized Developer ID".

## When Apple is slow

Apple's notary service sometimes takes far longer than its usual few minutes. Testing builds
wait at most 12 minutes; if Apple hasn't answered, they're published signed with your Developer
ID but not notarized (the build log says so). In-app updates check the signature themselves and
work as usual; only someone downloading that build's installer fresh needs **Open Anyway** once.
Stable releases (v-tags) always wait for notarization, up to 40 minutes per submission, and
nothing is published if Apple doesn't accept them.

## After the first signed update

Macs that installed an earlier, unsigned build update normally. Because the app's signature
changed, macOS may ask once more to allow local network access, and may show a "background
item added" notice for Start at Login. Allow both.
