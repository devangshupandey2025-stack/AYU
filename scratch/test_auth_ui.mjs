import { readFileSync } from 'fs';
import { resolve } from 'path';

const projectRoot = resolve('/Users/yojitarora/Documents/AYU');

function assert(condition, message) {
  if (!condition) {
    console.error(`❌ FAIL: ${message}`);
    process.exit(1);
  }
  console.log(`✅ PASS: ${message}`);
}

console.log('=== TEST 1: Protected Files Integrity ===');
const protectedFiles = [
  'src/pages/PatientDashboard.tsx',
  'src/pages/PatientDashboard.css',
  'src/components/heart/LandingHeartScene.tsx',
  'src/components/heart/HeartModel.tsx',
  'src/pages/AboutPage.tsx',
  'src/pages/AboutPage.css',
];

for (const file of protectedFiles) {
  const content = readFileSync(resolve(projectRoot, file), 'utf8');
  assert(content.length > 0, `Protected file ${file} exists and is non-empty`);
}

console.log('\n=== TEST 2: App.tsx Route Registration & Titles ===');
const appContent = readFileSync(resolve(projectRoot, 'src/app/App.tsx'), 'utf8');
assert(appContent.includes("path=\"login\" element={<LoginPage />}"), 'Route login is registered in App.tsx');
assert(appContent.includes("path=\"signup\" element={<SignupPage />}"), 'Route signup is registered in App.tsx');
assert(appContent.includes("pathname === '/login'"), 'Title configured for /login');
assert(appContent.includes("pathname === '/signup'"), 'Title configured for /signup');

console.log('\n=== TEST 3: Navbar Click Wiring ===');
const navbarContent = readFileSync(resolve(projectRoot, 'src/components/navigation/Navbar.tsx'), 'utf8');
assert(navbarContent.includes("navigate('/login')"), 'Navbar desktop/mobile Log In navigates to /login');
assert(navbarContent.includes("navigate('/signup')"), 'Navbar desktop/mobile Sign Up navigates to /signup');

console.log('\n=== TEST 4: Isolated AuthHeartScene Material & Lighting ===');
const authHeartContent = readFileSync(resolve(projectRoot, 'src/components/auth/AuthHeartScene.tsx'), 'utf8');
assert(authHeartContent.includes("const MODEL_URL = '/models/VH_M_Heart.glb';") && authHeartContent.includes("useGLTF(MODEL_URL)"), 'AuthHeartScene loads /models/VH_M_Heart.glb');
assert(authHeartContent.includes("Math.pow(Math.max(0, Math.sin(phase * Math.PI)), 5)") || authHeartContent.includes("Math.pow(Math.max(0, Math.sin(phaseRef.current * Math.PI)), 5)"), 'AuthHeartScene uses gentle organic pulse curve');
assert(authHeartContent.includes("prefers-reduced-motion"), 'AuthHeartScene respects prefers-reduced-motion');
assert(authHeartContent.includes("RoomEnvironment"), 'AuthHeartScene uses RoomEnvironment');
assert(authHeartContent.includes("0x7a1724"), 'AuthHeartScene applies landing outer heart color 0x7a1724');
assert(authHeartContent.includes("roughness: 0.34") && authHeartContent.includes("clearcoat: 0.58"), 'AuthHeartScene sets landing roughness 0.34 & clearcoat 0.58');
assert(authHeartContent.includes("0x3d0b16"), 'AuthHeartScene applies internal anatomy color 0x3d0b16');
assert(authHeartContent.includes("0xfb7185"), 'AuthHeartScene applies rim highlight tone 0xfb7185');
assert(authHeartContent.includes("AuthLightingRig") && authHeartContent.includes("hemisphereLight") && authHeartContent.includes("intensity={2.8}"), 'AuthHeartScene applies landing lighting rig');
assert(authHeartContent.includes("ACESFilmicToneMapping") && authHeartContent.includes("toneMappingExposure = 1.1"), 'AuthHeartScene uses matching ACESFilmicToneMapping and exposure');

console.log('\n=== TEST 5: AuthInput Accessibility & Security ===');
const authInputContent = readFileSync(resolve(projectRoot, 'src/components/auth/AuthInput.tsx'), 'utf8');
assert(authInputContent.includes("aria-invalid={Boolean(error)}"), 'AuthInput sets aria-invalid');
assert(authInputContent.includes("aria-describedby"), 'AuthInput sets aria-describedby for error messaging');
assert(authInputContent.includes("type=\"button\""), 'Password toggle has explicit type="button" to prevent accidental form submission');
assert(authInputContent.includes("aria-label={showPassword ? `Hide ${label}` : `Show ${label}`}"), 'Password toggle has accessible dynamic aria-label');

console.log('\n=== TEST 6: LoginPage Specifications & UI-Only Constraint ===');
const loginContent = readFileSync(resolve(projectRoot, 'src/pages/LoginPage.tsx'), 'utf8');
assert(loginContent.includes("Authentication integration pending."), 'LoginPage indicates pending auth integration');
assert(!loginContent.includes("localStorage.setItem('token'"), 'LoginPage does not write fake auth tokens');
assert(!loginContent.includes("navigate('/dashboard')"), 'LoginPage does not simulate redirect to /dashboard');
assert(loginContent.includes("Please enter your email address."), 'LoginPage validates empty email');
assert(loginContent.includes("Please enter a valid email address."), 'LoginPage validates email format');
assert(loginContent.includes("Please enter your password."), 'LoginPage validates password presence');

console.log('\n=== TEST 7: SignupPage Clerk Core 3 Integration ===');
const signupContent = readFileSync(resolve(projectRoot, 'src/pages/SignupPage.tsx'), 'utf8');
assert(!signupContent.includes("Authentication integration pending."), 'SignupPage does NOT fake success with pending notice');
assert(!signupContent.includes("localStorage.setItem('token'"), 'SignupPage does not write fake auth tokens');
assert(signupContent.includes("useSignUp"), 'SignupPage imports and uses useSignUp from @clerk/react');
assert(signupContent.includes("signUp.password"), 'SignupPage uses Core 3 signUp.password API');
assert(signupContent.includes("signUp.verifications.sendEmailCode"), 'SignupPage uses signUp.verifications.sendEmailCode');
assert(signupContent.includes("signUp.verifications.verifyEmailCode"), 'SignupPage uses signUp.verifications.verifyEmailCode');
assert(signupContent.includes("signUp.finalize"), 'SignupPage uses signUp.finalize to activate session');
assert(signupContent.includes("signUp.reset"), 'SignupPage uses signUp.reset for change email flow');
assert(signupContent.includes("id=\"clerk-captcha\""), 'SignupPage includes Clerk captcha mount point');
assert(signupContent.includes("Please enter your full name."), 'SignupPage validates name');
assert(signupContent.includes("Password must be at least 8 characters."), 'SignupPage validates password length');
assert(signupContent.includes("Passwords do not match."), 'SignupPage validates password confirmation');
assert(signupContent.includes("You must agree to the Terms and Privacy Policy."), 'SignupPage validates terms agreement');

console.log('\n=== TEST 8: AuthLayout & Responsive CSS ===');
const authCss = readFileSync(resolve(projectRoot, 'src/components/auth/AuthLayout.css'), 'utf8');
assert(authCss.includes("@media (max-width: 960px)"), 'AuthLayout has mobile/tablet responsive media query at 960px');
assert(authCss.includes("flex-direction: column"), 'AuthLayout stacks vertically on mobile/tablet screens');
assert(authCss.includes("@media (max-width: 480px)"), 'AuthLayout includes dedicated phone breakpoint at 480px');
assert(authCss.includes("@media (orientation: landscape) and (max-height: 500px)"), 'AuthLayout adapts to short landscape viewports');

console.log('\n🎉 ALL STATIC SPECIFICATION & INTEGRITY CHECKS PASSED!');
