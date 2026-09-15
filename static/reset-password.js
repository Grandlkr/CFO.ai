// ---------------------------------------------------------------------------
// Confirms a password reset. Supabase's emailed recovery link points here
// with a token in the URL fragment; the JS SDK (detectSessionInUrl: true by
// default) parses that itself and fires a PASSWORD_RECOVERY auth event --
// that event, not a plain getSession() check, is the documented way to know
// the link was valid and a temporary recovery session is active.
// ---------------------------------------------------------------------------
const supabaseUrl = 'https://twymrdyknhrijlzwpvpt.supabase.co';
const supabaseKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR3eW1yZHlrbmhyaWpsendwdnB0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMzNDAwODEsImV4cCI6MjA5ODkxNjA4MX0.VSbpFdtxVzZ5skJ3E5cs1TdHo1FtLVhULddlxiEXhP4";
const supabaseClient = window.supabase.createClient(supabaseUrl, supabaseKey);

const checkingEl = document.getElementById('resetChecking');
const formEl = document.getElementById('resetPasswordForm');
const invalidEl = document.getElementById('resetInvalid');
const passwordInput = document.getElementById('reset-password');
const confirmInput = document.getElementById('reset-password-confirm');
const messageEl = document.getElementById('reset-message');
const submitBtn = formEl.querySelector('button[type="submit"]');

const MIN_PASSWORD_LENGTH = 6;

function showState(state) {
    checkingEl.classList.toggle('hidden', state !== 'checking');
    formEl.classList.toggle('hidden', state !== 'form');
    invalidEl.classList.toggle('hidden', state !== 'invalid');
}

function showMessage(text, type) {
    messageEl.textContent = text;
    messageEl.classList.remove('hidden', 'text-error', 'text-on-tertiary-container');
    messageEl.classList.add(type === 'error' ? 'text-error' : 'text-on-tertiary-container');
}

let recoveryConfirmed = false;

supabaseClient.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') {
        recoveryConfirmed = true;
        showState('form');
    }
});

// Fallback in case the event fired before this listener attached (the SDK
// processes the URL on client creation, which happens above) -- a session
// existing at all here still means the recovery link was valid.
(async function checkInitialSession() {
    await new Promise(function (resolve) { setTimeout(resolve, 1200); });
    if (recoveryConfirmed) return;
    const { data } = await supabaseClient.auth.getSession();
    if (data && data.session) {
        recoveryConfirmed = true;
        showState('form');
    } else {
        showState('invalid');
    }
})();

formEl.addEventListener('submit', async function (e) {
    e.preventDefault();
    const password = passwordInput.value;
    const confirmPassword = confirmInput.value;

    if (password.length < MIN_PASSWORD_LENGTH) {
        showMessage('Password must be at least ' + MIN_PASSWORD_LENGTH + ' characters.', 'error');
        return;
    }
    if (password !== confirmPassword) {
        showMessage('Passwords do not match.', 'error');
        return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Updating...';
    try {
        const { error } = await supabaseClient.auth.updateUser({ password: password });
        if (error) {
            showMessage(error.message || 'Could not update your password. Please try again.', 'error');
            return;
        }
        // Sign out of the temporary recovery session -- the user logs back
        // in fresh with the new password, rather than this page silently
        // leaving them authenticated on a "reset" flow.
        await supabaseClient.auth.signOut();
        window.location.href = '/login?reset=success';
    } catch (err) {
        showMessage('Could not update your password. Please try again.', 'error');
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Update password';
    }
});
