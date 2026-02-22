document.addEventListener('DOMContentLoaded', () => {
    const loginForm = document.getElementById('login-form');
    const regStep1Form = document.getElementById('reg-step1-form');
    const regStep2Form = document.getElementById('reg-step2-form');
    const formTitle = document.getElementById('form-title');

    // Toggles
    document.getElementById('to-register').addEventListener('click', () => {
        showForm(regStep1Form, 'Register');
    });
    document.getElementById('back-to-login').addEventListener('click', () => {
        showForm(loginForm, 'Login');
    });
    document.getElementById('back-to-step1').addEventListener('click', () => {
        showForm(regStep1Form, 'Register');
    });

    function showForm(form, title) {
        [loginForm, regStep1Form, regStep2Form].forEach(f => f.classList.add('hidden'));
        form.classList.remove('hidden');
        formTitle.textContent = title;
    }

    // Login
    loginForm.onsubmit = async (e) => {
        e.preventDefault();
        const email = document.getElementById('login-email').value;
        const password = document.getElementById('login-password').value;

        try {
            const res = await fetch('/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password })
            });
            const data = await res.json();
            if (data.success) {
                localStorage.setItem('token', data.token);
                localStorage.setItem('user', JSON.stringify(data.user));
                window.location.href = 'index.html';
            } else {
                alert(data.error);
            }
        } catch (err) {
            alert('Login failed');
        }
    };

    // Register Step 1: Send OTP
    regStep1Form.onsubmit = async (e) => {
        e.preventDefault();
        const email = document.getElementById('reg-email').value;

        try {
            const res = await fetch('/api/auth/send-otp', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email })
            });
            const data = await res.json();
            if (data.success) {
                alert('OTP Sent! Check console (for now) or email.');
                showForm(regStep2Form, 'Verify & Set Password');
            } else {
                alert(data.error);
            }
        } catch (err) {
            alert('Failed to send OTP');
        }
    };

    // Register Step 2: Verify & Create
    regStep2Form.onsubmit = async (e) => {
        e.preventDefault();
        const email = document.getElementById('reg-email').value;
        const code = document.getElementById('reg-otp').value;
        const password = document.getElementById('reg-password').value;

        try {
            const res = await fetch('/api/auth/register', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, code, password })
            });
            const data = await res.json();
            if (data.success) {
                localStorage.setItem('token', data.token);
                localStorage.setItem('user', JSON.stringify(data.user));
                alert('Account Created!');
                window.location.href = 'index.html';
            } else {
                alert(data.error);
            }
        } catch (err) {
            alert('Registration failed');
        }
    };
});
