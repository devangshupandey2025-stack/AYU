import { readFileSync } from 'fs';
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
console.log('OCCLUSENSE AUTHENTICATION FINAL UX CLEANUP VERIFICATION');
console.log('============================================================');

// 1. Check LoginPage.tsx redirects
console.log('\n=== TEST 1: LoginPage.tsx Post-Auth & Signed-In Redirects ===');
const loginContent = readFileSync(resolve(projectRoot, 'src/pages/LoginPage.tsx'), 'utf8');
assert(loginContent.includes("navigate('/', { replace: true })"), 'Signed-in users redirected to /');
assert(!loginContent.includes("navigate('/dashboard'"), 'LoginPage has no redirects to /dashboard');
assert(loginContent.includes("const targetUrl = decorateUrl ? decorateUrl('/') : '/';"), 'Login finalize targetUrl is /');

// 2. Check SignupPage.tsx redirects
console.log('\n=== TEST 2: SignupPage.tsx Post-Auth & Signed-In Redirects ===');
const signupContent = readFileSync(resolve(projectRoot, 'src/pages/SignupPage.tsx'), 'utf8');
assert(signupContent.includes("navigate('/', { replace: true })"), 'Signed-in users redirected to /');
assert(!signupContent.includes("navigate('/dashboard'"), 'SignupPage has no redirects to /dashboard');
assert(signupContent.includes("const targetUrl = decorateUrl ? decorateUrl('/') : '/';"), 'Signup finalize targetUrl is /');

// 3. Check ProfileMenu.tsx (Manage account removed)
console.log('\n=== TEST 3: ProfileMenu.tsx Clean Desktop Structure ===');
const profileMenuContent = readFileSync(resolve(projectRoot, 'src/components/navigation/ProfileMenu.tsx'), 'utf8');
assert(!profileMenuContent.includes('openUserProfile'), 'openUserProfile removed from ProfileMenu.tsx');
assert(!profileMenuContent.toLowerCase().includes('manage account'), 'Manage account removed from ProfileMenu.tsx');
assert(profileMenuContent.includes('signOut({ redirectUrl: \'/\' })'), 'ProfileMenu retains real signOut to /');
assert(profileMenuContent.includes('fullName'), 'ProfileMenu displays user name');
assert(profileMenuContent.includes('primaryEmail'), 'ProfileMenu displays primary email');

// 4. Check Navbar.tsx (Mobile drawer Manage account removed)
console.log('\n=== TEST 4: Navbar.tsx Clean Mobile Drawer Structure ===');
const navbarContent = readFileSync(resolve(projectRoot, 'src/components/navigation/Navbar.tsx'), 'utf8');
assert(!navbarContent.includes('openUserProfile'), 'openUserProfile removed from Navbar.tsx');
assert(!navbarContent.toLowerCase().includes('manage account'), 'Manage account removed from mobile drawer');
assert(navbarContent.includes('handleDashboardClick'), 'Navbar retains Dashboard / Monitoring navigation');
assert(navbarContent.includes("navigate('/dashboard')"), 'Dashboard route remains accessible from navbar');

// 5. Check Dead Code across src/
console.log('\n=== TEST 5: Dead Code Absence across src/ ===');
try {
  execSync('git grep "openUserProfile" src/', { cwd: projectRoot, stdio: 'pipe' });
  assert(false, 'Found openUserProfile in src/');
} catch {
  assert(true, 'Zero occurrences of openUserProfile in src/');
}

try {
  execSync('git grep -i "manage account" src/', { cwd: projectRoot, stdio: 'pipe' });
  assert(false, 'Found "manage account" in src/');
} catch {
  assert(true, 'Zero occurrences of "manage account" in src/');
}

// 6. Check Protected Files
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

console.log('\n============================================================');
console.log('ALL FINAL UX CLEANUP TESTS PASSED (100%)');
console.log('============================================================\n');
