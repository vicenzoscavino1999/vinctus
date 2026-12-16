import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const rootDir = process.cwd();
const outputPackageRelativePath = 'docs/app-review-package.generated.md';
const outputReviewNotesRelativePath = 'docs/app-review-notes.generated.md';
const outputPackagePath = path.resolve(rootDir, outputPackageRelativePath);
const outputReviewNotesPath = path.resolve(rootDir, outputReviewNotesRelativePath);
const reviewNotesDraftPath = path.resolve(rootDir, 'docs/app-review-notes-draft.md');

const defaultValues = {
  privacyUrl: 'https://vinctus.vercel.app/privacy.html',
  termsUrl: 'https://vinctus.vercel.app/terms.html',
  communityUrl: 'https://vinctus.vercel.app/community-guidelines.html',
  supportUrl: 'https://vinctus.vercel.app/support.html',
  supportEmail: 'vicenzoscavino52@gmail.com',
  securityEmail: 'vicenzoscavino52@gmail.com',
  demoUid: 'reviewer_demo',
  demoEmail: 'reviewer@vinctus.local',
};

const placeholderRegex =
  /\[REPLACE_(?:REVIEW_EMAIL|REVIEW_PASSWORD)_BEFORE_SUBMIT\]|\[REPLACE_BEFORE_SUBMIT\]|<to be provided before submission>|placeholder/i;

const parseDotEnv = (raw) => {
  const map = new Map();
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator <= 0) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    map.set(key, value);
  }
  return map;
};

const readEnvMap = async () => {
  const envLocalPath = path.resolve(rootDir, '.env.local');
  const envExamplePath = path.resolve(rootDir, '.env.example');
  const values = new Map();
  let source = 'fallback-defaults';

  if (existsSync(envExamplePath)) {
    const raw = await fs.readFile(envExamplePath, 'utf8');
    for (const [key, value] of parseDotEnv(raw).entries()) {
      values.set(key, value);
    }
    source = '.env.example';
  }

  if (existsSync(envLocalPath)) {
    const raw = await fs.readFile(envLocalPath, 'utf8');
    for (const [key, value] of parseDotEnv(raw).entries()) {
      values.set(key, value);
    }
    return {
      source: source === '.env.example' ? '.env.local + .env.example' : '.env.local',
      values,
    };
  }

  return {
    source,
    values,
  };
};

const getEnvValue = (map, key, fallback) => {
  const value = (map.get(key) ?? '').trim();
  return value.length > 0 ? value : fallback;
};

const isValidEmail = (value) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);

const tryGit = (command, fallback = 'n/a') => {
  try {
    const output = execSync(command, {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const value = output.trim();
    return value.length > 0 ? value : fallback;
  } catch {
    return fallback;
  }
};

const hasPlaceholders = (raw) => placeholderRegex.test(raw);

// Credentials belong only in App Store Connect's private sign-in fields.
const renderReviewNotes = (draftContent) => {
  const content = draftContent.trimEnd() + '\n';
  return { content, hasPlaceholders: hasPlaceholders(content) };
};

const buildMarkdown = (ctx) => {
  const {
    generatedAtIso,
    envSource,
    branch,
    commitShort,
    appleFlag,
    urls,
    contacts,
    demo,
    reviewCredentialsReady,
    reviewNotesGeneratedPath,
    reviewNotesHasPlaceholders,
  } = ctx;

  const placeholderStatus = reviewNotesHasPlaceholders ? 'YES' : 'NO';
  const productionReviewEmail = reviewCredentialsReady
    ? 'Enter separately in App Store Connect'
    : '[REPLACE_REVIEW_EMAIL_BEFORE_SUBMIT]';
  const productionReviewPassword = reviewCredentialsReady
    ? 'Enter separately in App Store Connect'
    : '[REPLACE_REVIEW_PASSWORD_BEFORE_SUBMIT]';
  const reviewNotesCredentialAction =
    reviewNotesHasPlaceholders || !reviewCredentialsReady
      ? 'Set REVIEW_PROD_EMAIL + REVIEW_PROD_PASSWORD and rerun `npm run review:package`.'
      : 'Keep the review login in the private Sign-In Information fields only.';

  return `# App Review Package - Vinctus

Generated at: ${generatedAtIso}
Environment source: ${envSource}
Branch: ${branch}
Commit: ${commitShort}

## Reviewer Access

### Local QA / Emulators

- Seed command: \`npm run seed:app-review:emulators\`
- Email: \`${demo.email}\`
- Password: \`Review123!\`
- UID: \`${demo.uid}\`

### Production App Review (before submit)

- Email: ${productionReviewEmail}
- Password: ${productionReviewPassword}
- Generated review notes: \`${reviewNotesGeneratedPath}\`
- Placeholders still present in generated review-notes: ${placeholderStatus}

## Legal and Support

- Privacy Policy: ${urls.privacy}
- Terms of Service: ${urls.terms}
- Community Guidelines: ${urls.community}
- Support URL: ${urls.support}
- Support email: ${contacts.support}
- Security email: ${contacts.security}

## Auth and Access Notes

- Apple Sign-In flag in env: \`${appleFlag || '<unset>'}\`
- Rule: if Google Sign-In is visible in iOS production, Apple Sign-In must also be visible.
- Setup guide: \`docs/apple-sign-in-setup.md\`

## Reviewer Quick Path

1. Login with demo account.
2. Go to Settings and verify legal links, AI consent toggle, and Delete Account entrypoint.
3. Open Perfil → Ajustes → Legal y soporte and verify the support contact.
4. Open Feed/Post and verify comment/report flow.
5. Open Messages and verify direct + group conversations.
6. Verify moderation separately with an administrator. Never make the reviewer an admin.

## Compliance Evidence Map

- Sign in with Apple wiring: \`src/app/providers/AuthContext.tsx\`, \`src/features/auth/components/LoginScreen.tsx\`
- Delete account backend + status: \`functions/src/deleteAccount.ts\`
- UGC reports + queue trigger: \`src/shared/lib/firestore/reports.ts\`, \`functions/src/index.ts\`
- AI consent enforcement: \`api/chat.ts\`, \`functions/src/arena/createDebate.ts\`
- Safe area baseline: \`src/index.css\`
- Offline UX banner: \`src/app/routes/AppLayout.tsx\`

## Submission Commands

\`\`\`bash
npm run review:package
npm run preflight:appstore
npm run lint
npm run typecheck
npm run build
\`\`\`

## Manual Blockers Before Submit

1. ${reviewNotesCredentialAction}
2. Complete Apple Developer paid setup and Firebase Apple provider config.
3. Build/TestFlight validation on real iPhone with signed iOS binary.
4. Complete App Store Connect privacy labels and age rating questionnaire.

## Source Docs

- \`docs/app-store-readiness.md\`
- \`docs/app-store-submission-checklist.md\`
- \`docs/app-store-metadata-draft.md\`
- \`docs/app-review-notes-draft.md\`
- \`docs/app-review-demo-account.md\`
`;
};

const main = async () => {
  const envInfo = await readEnvMap();
  const values = envInfo.values;

  if (!existsSync(reviewNotesDraftPath)) {
    throw new Error('Missing docs/app-review-notes-draft.md');
  }

  const reviewNotesDraftRaw = await fs.readFile(reviewNotesDraftPath, 'utf8');
  const reviewProdEmail =
    process.env.REVIEW_PROD_EMAIL || getEnvValue(values, 'REVIEW_PROD_EMAIL', '');
  const reviewProdPassword =
    process.env.REVIEW_PROD_PASSWORD || getEnvValue(values, 'REVIEW_PROD_PASSWORD', '');
  const reviewCredentialsReady =
    isValidEmail(reviewProdEmail) && reviewProdPassword.trim().length >= 8;
  const renderedReviewNotes = renderReviewNotes(reviewNotesDraftRaw);

  const urls = {
    privacy: getEnvValue(values, 'VITE_PRIVACY_POLICY_URL', defaultValues.privacyUrl),
    terms: getEnvValue(values, 'VITE_TERMS_OF_SERVICE_URL', defaultValues.termsUrl),
    community: getEnvValue(values, 'VITE_COMMUNITY_GUIDELINES_URL', defaultValues.communityUrl),
    support: getEnvValue(values, 'VITE_SUPPORT_URL', defaultValues.supportUrl),
  };

  const contacts = {
    support: getEnvValue(values, 'VITE_SUPPORT_EMAIL', defaultValues.supportEmail),
    security: getEnvValue(values, 'VITE_SECURITY_EMAIL', defaultValues.securityEmail),
  };

  const demo = {
    uid: getEnvValue(values, 'REVIEW_DEMO_UID', defaultValues.demoUid),
    email: getEnvValue(values, 'REVIEW_DEMO_EMAIL', defaultValues.demoEmail),
  };

  const appleFlag = getEnvValue(values, 'VITE_ENABLE_APPLE_SIGN_IN', '');

  const markdown = buildMarkdown({
    generatedAtIso: new Date().toISOString(),
    envSource: envInfo.source,
    branch: tryGit('git rev-parse --abbrev-ref HEAD'),
    commitShort: tryGit('git rev-parse --short HEAD'),
    appleFlag,
    urls,
    contacts,
    demo,
    reviewCredentialsReady,
    reviewNotesGeneratedPath: outputReviewNotesRelativePath,
    reviewNotesHasPlaceholders: renderedReviewNotes.hasPlaceholders,
  });

  await fs.writeFile(outputReviewNotesPath, renderedReviewNotes.content, 'utf8');
  await fs.writeFile(outputPackagePath, markdown, 'utf8');
  console.log(`[review-package] generated ${outputReviewNotesRelativePath}`);
  console.log(`[review-package] generated ${outputPackageRelativePath}`);
};

main().catch((error) => {
  console.error('[review-package] failed:', error);
  process.exit(1);
});
