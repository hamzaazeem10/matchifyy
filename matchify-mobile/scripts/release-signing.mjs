// Makes the release build use the Matchify release key instead of the debug key. Run after `expo prebuild`.
// The key comes from the environment (never from this repository):
//   ANDROID_KEYSTORE_FILE      path to the .jks/.keystore file
//   ANDROID_KEYSTORE_PASSWORD  ANDROID_KEY_ALIAS  ANDROID_KEY_PASSWORD
// Without ANDROID_KEYSTORE_FILE it changes nothing, and the release APK stays signed with the debug key.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const keystore = process.env.ANDROID_KEYSTORE_FILE;
if (!keystore) {
  console.log('ANDROID_KEYSTORE_FILE not set: the release APK is signed with the debug key.');
  process.exit(0);
}
if (!existsSync(keystore)) throw new Error(`Keystore not found: ${keystore}`);
for (const name of ['ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS', 'ANDROID_KEY_PASSWORD']) {
  if (!process.env[name]) throw new Error(`${name} is not set`);
}

const gradle = resolve(import.meta.dirname, '../android/app/build.gradle');
let text = readFileSync(gradle, 'utf8');
if (text.includes('signingConfigs.release')) process.exit(0);

const release = `
        release {
            storeFile file(System.getenv('ANDROID_KEYSTORE_FILE'))
            storePassword System.getenv('ANDROID_KEYSTORE_PASSWORD')
            keyAlias System.getenv('ANDROID_KEY_ALIAS')
            keyPassword System.getenv('ANDROID_KEY_PASSWORD')
        }`;
const configs = /signingConfigs \{\n/;
const releaseType = /(buildTypes \{[\s\S]*?release \{[\s\S]*?signingConfig )signingConfigs\.debug/;
if (!configs.test(text) || !releaseType.test(text)) throw new Error('android/app/build.gradle has an unexpected layout');
text = text.replace(configs, (m) => m + release.slice(1) + '\n').replace(releaseType, '$1signingConfigs.release');
writeFileSync(gradle, text);
console.log('Release build signed with the key in ANDROID_KEYSTORE_FILE.');
