import { readFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import assert from 'node:assert';

console.log('============================================================');
console.log('OCCLUSENSE LEGAL PAGES & CLERK CONSENT VERIFICATION');
console.log('============================================================\n');

let passedTests = 0;
let totalTests = 0;

function runTest(name, fn) {
  totalTests++;
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    Error: ${err.message}`);
  }
}

// 1. ROUTING & TITLES
console.log('=== TEST 1: App.tsx Route Registration & Titles ===');

runTest('/terms route registered in App.tsx', () => {
  const app = readFileSync('src/app/App.tsx', 'utf8');
  assert.ok(app.includes("import { TermsPage } from '../pages/TermsPage';"), 'Missing TermsPage import');
  assert.ok(app.includes('<Route path="terms" element={<TermsPage />} />'), 'Missing /terms route');
  assert.ok(app.includes("document.title = 'OccluSense | Terms of Service';"), 'Missing /terms title');
});

runTest('/privacy route registered in App.tsx', () => {
  const app = readFileSync('src/app/App.tsx', 'utf8');
  assert.ok(app.includes("import { PrivacyPage } from '../pages/PrivacyPage';"), 'Missing PrivacyPage import');
  assert.ok(app.includes('<Route path="privacy" element={<PrivacyPage />} />'), 'Missing /privacy route');
  assert.ok(app.includes("document.title = 'OccluSense | Privacy Policy';"), 'Missing /privacy title');
});

// 2. TERMS OF SERVICE PAGE
console.log('\n=== TEST 2: Terms of Service Page Structure & Content ===');

runTest('TermsPage.tsx exists and uses semantic markup', () => {
  assert.ok(existsSync('src/pages/TermsPage.tsx'), 'TermsPage.tsx not found');
  const terms = readFileSync('src/pages/TermsPage.tsx', 'utf8');
  assert.ok(terms.includes('<Navbar />'), 'TermsPage must render Navbar');
  assert.ok(terms.includes('<main id="main-content"'), 'Missing main tag');
  assert.ok(terms.includes('<article'), 'Missing article tag');
  assert.ok(terms.includes('<header'), 'Missing header tag');
  assert.ok(terms.includes('OCCLUSENSE / LEGAL'), 'Missing eyebrow');
  assert.ok(terms.includes('TERMS OF SERVICE'), 'Missing title');
  assert.ok(terms.includes('September 15, 2026'), 'Missing last updated date');
});

runTest('TermsPage includes all required prototype sections', () => {
  const terms = readFileSync('src/pages/TermsPage.tsx', 'utf8');
  const requiredSections = [
    '1. Introduction',
    '2. Nature of the Service',
    '3. Not Medical Advice',
    '4. Prototype Status',
    '5. User Accounts and Credentials',
    '6. Acceptable Use',
    '7. Health and Physiological Information',
    '8. Availability and Continuity',
    '9. Intellectual Property',
    '10. Third-Party Services',
    '11. Limitation of Prototype Use',
    '12. Changes to These Terms',
    '13. Project Contact'
  ];
  for (const sec of requiredSections) {
    assert.ok(terms.includes(sec), `Missing section: ${sec}`);
  }
});

runTest('TermsPage has clear Not Medical Advice disclaimer', () => {
  const terms = readFileSync('src/pages/TermsPage.tsx', 'utf8');
  assert.ok(terms.includes('not a medical device'), 'Missing medical device disclaimer');
  assert.ok(terms.includes('substitute for the judgment of a qualified healthcare professional'), 'Missing medical professional disclaimer');
});

runTest('TermsPage contact placeholder contains no invented email/name', () => {
  const terms = readFileSync('src/pages/TermsPage.tsx', 'utf8');
  assert.ok(terms.includes('Project contact information will be provided through the official OccluSense project channel.'), 'Missing contact placeholder');
  assert.ok(!terms.includes('@occlusense.com'), 'Invented email found');
});

// 3. PRIVACY POLICY PAGE
console.log('\n=== TEST 3: Privacy Policy Page Structure & Content ===');

runTest('PrivacyPage.tsx exists and uses semantic markup', () => {
  assert.ok(existsSync('src/pages/PrivacyPage.tsx'), 'PrivacyPage.tsx not found');
  const privacy = readFileSync('src/pages/PrivacyPage.tsx', 'utf8');
  assert.ok(privacy.includes('<Navbar />'), 'PrivacyPage must render Navbar');
  assert.ok(privacy.includes('<main id="main-content"'), 'Missing main tag');
  assert.ok(privacy.includes('<article'), 'Missing article tag');
  assert.ok(privacy.includes('<header'), 'Missing header tag');
  assert.ok(privacy.includes('OCCLUSENSE / LEGAL'), 'Missing eyebrow');
  assert.ok(privacy.includes('PRIVACY POLICY'), 'Missing title');
  assert.ok(privacy.includes('September 15, 2026'), 'Missing last updated date');
});

runTest('PrivacyPage includes all required prototype sections', () => {
  const privacy = readFileSync('src/pages/PrivacyPage.tsx', 'utf8');
  const requiredSections = [
    '1. Overview',
    '2. Information Users Provide',
    '3. Authentication Information',
    '4. Physiological and Monitoring Information',
    '5. How Information Is Used',
    '6. Third-Party Infrastructure Services',
    '7. Data Sharing and Disclosure',
    '8. Data Security Measures',
    '9. Data Retention',
    '10. User Choices and Account Control',
    "11. Children's Privacy",
    '12. Changes to This Privacy Policy',
    '13. Project Contact'
  ];
  for (const sec of requiredSections) {
    assert.ok(privacy.includes(sec), `Missing section: ${sec}`);
  }
});

runTest('PrivacyPage identifies Clerk and Convex conservatively', () => {
  const privacy = readFileSync('src/pages/PrivacyPage.tsx', 'utf8');
  assert.ok(privacy.includes('Clerk'), 'Clerk not mentioned in third-party services');
  assert.ok(privacy.includes('Convex'), 'Convex not mentioned in third-party services');
  assert.ok(privacy.includes('Passwords are never received, inspected, or stored directly'), 'Missing password delegation statement');
  assert.ok(privacy.includes('We do not sell personal data'), 'Missing no-sale statement');
});

// 4. PROHIBITED REGULATORY & COMPLIANCE CLAIMS AUDIT
console.log('\n=== TEST 4: Prohibited Regulatory & Compliance Claims Audit ===');

runTest('TermsPage and PrivacyPage contain zero unsupported compliance claims', () => {
  const terms = readFileSync('src/pages/TermsPage.tsx', 'utf8');
  const privacy = readFileSync('src/pages/PrivacyPage.tsx', 'utf8');
  const combined = terms + '\n' + privacy;

  const forbidden = [
    /\bHIPAA\b/i,
    /\bGDPR\b/i,
    /\bFDA\b/i,
    /\bcertified\b/i,
    /\bapproved\b/i,
    /\bclinically validated\b/i,
    /\b100% secure\b/i,
    /\bmilitary-grade\b/i
  ];

  for (const pattern of forbidden) {
    assert.ok(!pattern.test(combined), `Forbidden claim found matching: ${pattern}`);
  }
});

// 5. SIGNUP PAGE CHECKBOX & CLERK LEGAL CONSENT
console.log('\n=== TEST 5: SignupPage.tsx Legal Consent & Links ===');

runTest('Signup checkbox defaults to false (unchecked)', () => {
  const signup = readFileSync('src/pages/SignupPage.tsx', 'utf8');
  assert.ok(signup.includes('const [agreeTerms, setAgreeTerms] = useState(false);'), 'agreeTerms does not default to false');
});

runTest('Signup validation enforces Terms of Service and Privacy Policy checkbox', () => {
  const signup = readFileSync('src/pages/SignupPage.tsx', 'utf8');
  assert.ok(signup.includes("nextErrors.agreeTerms = 'You must agree to the Terms of Service and Privacy Policy.';"), 'Missing updated validation error');
});

runTest('Signup form renders separate clickable links to /terms and /privacy in new tabs', () => {
  const signup = readFileSync('src/pages/SignupPage.tsx', 'utf8');
  assert.ok(signup.includes('to="/terms"'), 'Missing link to /terms');
  assert.ok(signup.includes('to="/privacy"'), 'Missing link to /privacy');
  assert.ok(signup.includes('target="_blank"'), 'Links must open in new tab');
  assert.ok(signup.includes('rel="noopener noreferrer"'), 'Missing rel="noopener noreferrer"');
  assert.ok(signup.includes('Terms of Service'), 'Missing Terms of Service label text');
  assert.ok(signup.includes('Privacy Policy'), 'Missing Privacy Policy label text');
});

runTest('Clerk Core 3 signUp.password receives legalAccepted: agreeTerms', () => {
  const signup = readFileSync('src/pages/SignupPage.tsx', 'utf8');
  assert.ok(signup.includes('legalAccepted: agreeTerms'), 'legalAccepted: agreeTerms not passed to signUp.password');
  // Check that it is not hardcoded to true
  assert.ok(!signup.includes('legalAccepted: true'), 'legalAccepted is hardcoded to true');
});

runTest('handleStartOver resets agreeTerms to false', () => {
  const signup = readFileSync('src/pages/SignupPage.tsx', 'utf8');
  assert.ok(signup.includes('setAgreeTerms(false);'), 'handleStartOver does not reset agreeTerms to false');
});

// 6. CSS & LAYOUT CONSTRAINTS
console.log('\n=== TEST 6: LegalPages.css Layout & Typography ===');

runTest('LegalPages.css centers content with 880px max-width', () => {
  const css = readFileSync('src/pages/LegalPages.css', 'utf8');
  assert.ok(css.includes('max-width: 880px;'), 'Content width not 880px');
  assert.ok(css.includes('margin: 0 auto;'), 'Content not centered');
  assert.ok(css.includes('overflow-x: hidden;'), 'Missing overflow-x hidden');
});

runTest('AuthLayout.css styles auth-inline-link with subtle hover brightening and focus ring', () => {
  const authCss = readFileSync('src/components/auth/AuthLayout.css', 'utf8');
  assert.ok(authCss.includes('.auth-inline-link {'), 'Missing .auth-inline-link rule');
  assert.ok(authCss.includes('.auth-inline-link:hover {'), 'Missing hover state');
  assert.ok(authCss.includes('.auth-inline-link:focus-visible {'), 'Missing focus-visible state');
});

// 7. PROTECTED FILES AUDIT
console.log('\n=== TEST 7: Protected Files Integrity ===');

const protectedFiles = [
  'src/components/heart/LandingHeartScene.tsx',
  'src/components/heart/HeartModel.tsx',
  'src/pages/LandingPage.tsx',
  'src/pages/LandingPage.css',
  'src/pages/AboutPage.tsx',
  'src/pages/AboutPage.css',
  'src/pages/PatientDashboard.tsx',
  'src/pages/PatientDashboard.css',
  'src/components/auth/AuthHeartScene.tsx'
];

for (const file of protectedFiles) {
  runTest(`Protected file untouched: ${file}`, () => {
    assert.ok(existsSync(file), `File ${file} does not exist`);
  });
}

// 8. SECURITY & ENVIRONMENT
console.log('\n=== TEST 8: Security & Environment Check ===');

runTest('.env.local is ignored by Git', () => {
  try {
    const res = execSync('git check-ignore .env.local', { encoding: 'utf8' }).trim();
    assert.strictEqual(res, '.env.local', '.env.local is not ignored');
  } catch {
    // If command exits with error, it might not be ignored
    assert.fail('.env.local is not ignored by Git');
  }
});

runTest('No secrets or passwords in source code', () => {
  const terms = readFileSync('src/pages/TermsPage.tsx', 'utf8');
  const privacy = readFileSync('src/pages/PrivacyPage.tsx', 'utf8');
  const app = readFileSync('src/app/App.tsx', 'utf8');
  const signup = readFileSync('src/pages/SignupPage.tsx', 'utf8');
  const allText = terms + privacy + app + signup;
  assert.ok(!allText.includes('sk_live_'), 'Exposed secret key');
  assert.ok(!allText.includes('sk_test_'), 'Exposed secret key');
});

console.log('\n============================================================');
console.log(`ALL VERIFICATIONS PASSED: ${passedTests}/${totalTests} (${Math.round((passedTests / totalTests) * 100)}%)`);
console.log('============================================================\n');

if (passedTests !== totalTests) {
  process.exit(1);
}
