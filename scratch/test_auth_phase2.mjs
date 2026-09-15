import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { execSync } from 'child_process';

const projectRoot = resolve('/Users/yojitarora/Documents/AYU');

function assert(condition, message) {
  if (!condition) {
    console.error(`❌ FAIL: ${message}`);
    process.exit(1);
  }
  console.log(`  ✓ ${message}`);
}

console.log('============================================================');
console.log('OCCLUSENSE AUTHENTICATION PHASE 2 SPECIFICATION VERIFICATION');
console.log('============================================================');

// 1. Check No Legacy Clerk Imports
console.log('\n=== TEST 1: Modern Clerk API Usage ===');
const srcFiles = [
  'src/pages/LoginPage.tsx',
  'src/pages/SignupPage.tsx',
  'src/components/navigation/Navbar.tsx',
  'src/components/navigation/ProfileMenu.tsx',
  'src/main.tsx',
];

for (const relPath of srcFiles) {
  const fullPath = resolve(projectRoot, relPath);
  if (existsSync(fullPath)) {
    const content = readFileSync(fullPath, 'utf8');
    assert(!content.includes('@clerk/react/legacy'), `${relPath} does not import legacy Clerk`);
    assert(content.includes('@clerk/react'), `${relPath} imports current @clerk/react`);
  }
}

// 2. Verify LoginPage.tsx
console.log('\n=== TEST 2: LoginPage.tsx Real Auth Integration ===');
const loginContent = readFileSync(resolve(projectRoot, 'src/pages/LoginPage.tsx'), 'utf8');
assert(!loginContent.includes('Authentication integration pending.'), 'Removed "Authentication integration pending." note');
assert(loginContent.includes('useSignIn()') || loginContent.includes('useSignIn'), 'Uses current useSignIn() hook');
assert(loginContent.includes('useAuth()') || loginContent.includes('useAuth'), 'Uses current useAuth() hook');
assert(loginContent.includes('emailAddress: email.trim()'), 'Uses emailAddress property in signIn.password');
assert(loginContent.includes('signIn.password'), 'Calls signIn.password');
assert(loginContent.includes('signIn.finalize'), 'Calls signIn.finalize');
assert(loginContent.includes("signIn.status === 'complete'"), 'Handles complete status separately');
assert(loginContent.includes("signIn.status === 'needs_client_trust'"), 'Handles needs_client_trust status separately');
assert(loginContent.includes("signIn.status === 'needs_second_factor'"), 'Handles needs_second_factor status separately');
assert(loginContent.includes("signIn.status === 'needs_first_factor'"), 'Handles needs_first_factor status separately');
assert(loginContent.includes('signIn.mfa.sendEmailCode'), 'Uses Core 3 Device Trust / MFA sendEmailCode');
assert(loginContent.includes('signIn.mfa.verifyEmailCode'), 'Uses Core 3 Device Trust / MFA verifyEmailCode');
assert(loginContent.includes('navigate(\'/dashboard\', { replace: true })'), 'Redirects authenticated users to /dashboard');
assert(loginContent.includes('LOGGING IN...'), 'Displays loading state on submit button');

// 3. Verify Navbar.tsx
console.log('\n=== TEST 3: Auth-Aware Navbar & Mobile Drawer ===');
const navbarContent = readFileSync(resolve(projectRoot, 'src/components/navigation/Navbar.tsx'), 'utf8');
assert(navbarContent.includes('useUser()') || navbarContent.includes('useUser'), 'Navbar consumes useUser()');
assert(navbarContent.includes('useClerk()') || navbarContent.includes('useClerk'), 'Navbar consumes useClerk()');
assert(navbarContent.includes('<ProfileMenu />'), 'Renders ProfileMenu when signed in');
assert(navbarContent.includes('occlusense-auth-placeholder'), 'Renders placeholder during Clerk loading');
assert(navbarContent.includes('occlusense-mobile-profile-card'), 'Renders mobile profile card in drawer');
assert(navbarContent.includes('openUserProfile'), 'Supports openUserProfile');
assert(navbarContent.includes('signOut'), 'Supports signOut');

// 4. Verify ProfileMenu.tsx
console.log('\n=== TEST 4: ProfileMenu Component & Accessibility ===');
const profileMenuContent = readFileSync(resolve(projectRoot, 'src/components/navigation/ProfileMenu.tsx'), 'utf8');
assert(profileMenuContent.includes('useUser()') || profileMenuContent.includes('useUser'), 'ProfileMenu consumes useUser()');
assert(profileMenuContent.includes('useClerk()') || profileMenuContent.includes('useClerk'), 'ProfileMenu consumes useClerk()');
assert(profileMenuContent.includes('openUserProfile()'), 'ProfileMenu calls openUserProfile()');
assert(profileMenuContent.includes('signOut({ redirectUrl: \'/\' })'), 'ProfileMenu calls real signOut with redirectUrl');
assert(profileMenuContent.includes('aria-haspopup="menu"'), 'Trigger has aria-haspopup="menu"');
assert(profileMenuContent.includes('aria-expanded={isOpen}'), 'Trigger has dynamic aria-expanded');
assert(profileMenuContent.includes('role="menu"'), 'Dropdown has role="menu"');
assert(profileMenuContent.includes('role="menuitem"'), 'Actions have role="menuitem"');
assert(profileMenuContent.includes('Escape'), 'Handles Escape key dismissal');
assert(profileMenuContent.includes('mousedown'), 'Handles click-outside dismissal');

// 5. Verify Navbar.css
console.log('\n=== TEST 5: Navbar.css Dark Restrained Styles ===');
const navbarCss = readFileSync(resolve(projectRoot, 'src/components/navigation/Navbar.css'), 'utf8');
assert(navbarCss.includes('.occlusense-btn-profile'), 'Styles for .occlusense-btn-profile');
assert(navbarCss.includes('.occlusense-profile-dropdown'), 'Styles for .occlusense-profile-dropdown');
assert(navbarCss.includes('rgba(8, 10, 14, 0.97)'), 'Dropdown uses approved dark background rgba(8, 10, 14, 0.97)');
assert(navbarCss.includes('rgba(255, 255, 255, 0.12)'), 'Dropdown uses approved border rgba(255, 255, 255, 0.12)');
assert(navbarCss.includes('.occlusense-auth-placeholder'), 'Styles for .occlusense-auth-placeholder');
assert(navbarCss.includes('.occlusense-mobile-profile-card'), 'Styles for .occlusense-mobile-profile-card');

// 6. Verify Protected Files Remain Untouched
console.log('\n=== TEST 6: Protected Files Integrity ===');
const gitStatus = execSync('git status -s', { cwd: projectRoot, encoding: 'utf8' });
const modifiedFiles = gitStatus
  .split('\n')
  .filter((line) => line.trim().length > 0)
  .map((line) => line.trim().split(/\s+/).pop());

const protectedFiles = [
  'src/components/heart/LandingHeartScene.tsx',
  'src/components/heart/HeartModel.tsx',
  'src/pages/LandingPage.tsx',
  'src/pages/LandingPage.css',
  'src/pages/AboutPage.tsx',
  'src/pages/AboutPage.css',
  'src/pages/PatientDashboard.tsx',
  'src/pages/PatientDashboard.css',
  'src/components/auth/AuthHeartScene.tsx',
  'src/components/auth/AuthLayout.tsx',
];

for (const pFile of protectedFiles) {
  assert(!modifiedFiles.includes(pFile), `Protected file untouched: ${pFile}`);
}

// 7. Security Check: .env.local ignored
console.log('\n=== TEST 7: Security & Secrets Check ===');
const checkIgnore = execSync('git check-ignore .env.local', { cwd: projectRoot, encoding: 'utf8' }).trim();
assert(checkIgnore.includes('.env.local'), '.env.local is safely ignored by Git');

console.log('\n============================================================');
console.log('ALL PHASE 2 VERIFICATION SUITES PASSED (100%)');
console.log('============================================================\n');
