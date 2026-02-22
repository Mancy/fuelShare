const APP_CURRENCY_DEFAULT = 'USD';
let APP_CURRENCY = APP_CURRENCY_DEFAULT;

// Last submitted form values (session-only, for prefill)
let lastSubmitted = { trip: null, fuel: null, tollsTopup: null, tollsUse: null, pay: null };

const FORM_FIELDS = {
    trip: ['trip-driver', 'trip-distance', 'trip-current-read', 'trip-consumption', 'trip-date', 'trip-time', 'trip-note'],
    fuel: ['fuel-driver', 'fuel-amount', 'fuel-price', 'fuel-liters', 'fuel-date', 'fuel-time'],
    tollsUse: ['tolls-use-driver', 'tolls-use-amount', 'tolls-use-desc', 'tolls-use-date', 'tolls-use-time'],
    tollsTopup: ['tolls-topup-driver', 'tolls-topup-amount', 'tolls-topup-date', 'tolls-topup-time'],
    pay: ['pay-payer', 'pay-payee', 'pay-amount', 'pay-date', 'pay-time']
};

const SECTION_TO_FORM_KEY = {
    'section-trip': 'trip',
    'section-tolls-use': 'tollsUse',
    'section-fuel': 'fuel',
    'section-tolls-topup': 'tollsTopup',
    'section-pay': 'pay'
};

function setDefaultDateTimes() {
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    const timeStr = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
    ['trip', 'tolls-use', 'fuel', 'tolls-topup', 'pay'].forEach(prefix => {
        const dateEl = document.getElementById(prefix + '-date');
        const timeEl = document.getElementById(prefix + '-time');
        if (dateEl) dateEl.value = dateStr;
        if (timeEl) timeEl.value = timeStr;
    });
}

function getFormSnapshot(formKey) {
    const ids = FORM_FIELDS[formKey];
    if (!ids) return null;
    const snap = {};
    ids.forEach(id => {
        if (id === 'trip-driver') {
            const checkboxes = document.querySelectorAll('#trip-driver-list input[name="trip-driver"]:checked');
            snap[id] = Array.from(checkboxes).map(cb => cb.value).filter(Boolean);
            return;
        }
        const el = document.getElementById(id);
        if (!el) return;
        if (el.multiple && el.tagName === 'SELECT') {
            snap[id] = Array.from(el.selectedOptions).map(o => o.value).filter(Boolean);
        } else {
            snap[id] = el.value || '';
        }
    });
    return snap;
}

function setFormFromSnapshot(formKey, snapshot) {
    if (!snapshot) return;
    const ids = FORM_FIELDS[formKey];
    if (!ids) return;
    ids.forEach(id => {
        const val = snapshot[id];
        if (id === 'trip-driver' && Array.isArray(val)) {
            document.querySelectorAll('#trip-driver-list input[name="trip-driver"]').forEach(cb => {
                cb.checked = val.includes(cb.value);
            });
            return;
        }
        const el = document.getElementById(id);
        if (!el) return;
        if (el.multiple && el.tagName === 'SELECT' && Array.isArray(val)) {
            Array.from(el.options).forEach(opt => {
                opt.selected = val.includes(opt.value);
            });
        } else if (val !== undefined && val !== null) {
            el.value = val;
        }
    });
}

function prefillFormForSection(sectionId) {
    const formKey = SECTION_TO_FORM_KEY[sectionId];
    if (!formKey || !lastSubmitted[formKey]) return;
    setFormFromSnapshot(formKey, lastSubmitted[formKey]);
}

document.addEventListener('DOMContentLoaded', () => {
    checkAuth();
    setDefaultDateTimes();

    (async function init() {
        await fetchConfig();
        fetchSummary();
        await fetchDrivers();
        fetchFuel();
        fetchTolls();
        prefillFormForSection(document.querySelector('.form-section.active')?.id || 'section-trip');
    })();

    // Navigation Tabs
    const tabs = document.querySelectorAll('.nav-tab');
    const sections = document.querySelectorAll('.form-section');

    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');

            sections.forEach(s => {
                s.classList.remove('active');
                s.classList.add('hidden');
            });
            const targetId = tab.dataset.target;
            const targetSection = document.getElementById(targetId);
            targetSection.classList.remove('hidden');
            targetSection.classList.add('active');
            prefillFormForSection(targetId);
        });
    });

    // Settings Toggle
    document.getElementById('btn-settings').addEventListener('click', () => {
        document.getElementById('settings-view').classList.remove('hidden');
    });

    document.getElementById('btn-close-settings').addEventListener('click', () => {
        document.getElementById('settings-view').classList.add('hidden');
    });

    // Logout
    document.getElementById('btn-logout').addEventListener('click', () => {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.href = 'login.html';
    });

    // Reports
    document.getElementById('btn-reports').addEventListener('click', async () => {
        document.getElementById('reports-view').classList.remove('hidden');
        await fetchReports();
    });

    document.getElementById('btn-close-reports').addEventListener('click', () => {
        document.getElementById('reports-view').classList.add('hidden');
    });

    document.getElementById('btn-email-report').addEventListener('click', async () => {
        const user = JSON.parse(localStorage.getItem('user'));
        if (!user || !user.email) return alert('No email found for current user');

        if (confirm(`Send report to ${user.email}?`)) {
            const success = await post('/api/reports/email', { email: user.email });
            if (success) alert('Email Sent!');
        }
    });

    // Test SMTP
    document.getElementById('btn-test-smtp').addEventListener('click', handleTestSmtp);

    // Fuel Auto-Calc
    setupFuelAutoCalc();

    // Form Listeners
    document.getElementById('trip-form').onsubmit = handleAddTrip;
    document.getElementById('fuel-form').onsubmit = handleAddFuel;
    document.getElementById('payment-form').onsubmit = handlePayment;
    document.getElementById('tolls-topup-form').onsubmit = handleTollsTopup;
    document.getElementById('tolls-use-form').onsubmit = handleTollsUsage;
    document.getElementById('config-form').onsubmit = handleConfig;
    document.getElementById('driver-form').onsubmit = handleAddDriver;
});

function checkAuth() {
    const token = localStorage.getItem('token');
    if (!token) {
        window.location.href = 'login.html';
    }
}

function getAuthHeaders() {
    const token = localStorage.getItem('token');
    return {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
    };
}

// Wrapper for fetch to handle 401
async function authFetch(url, options = {}) {
    options.headers = { ...options.headers, ...getAuthHeaders() };
    const res = await fetch(url, options);
    if (res.status === 401) {
        localStorage.removeItem('token');
        window.location.href = 'login.html';
        return null; // Stop
    }
    return res;
}

function setupFuelAutoCalc() {
    const amountInput = document.getElementById('fuel-amount');
    const priceInput = document.getElementById('fuel-price');
    const litersInput = document.getElementById('fuel-liters');

    function calc() {
        const amount = parseFloat(amountInput.value);
        const price = parseFloat(priceInput.value);
        const liters = parseFloat(litersInput.value);

        if (amount && price && document.activeElement !== litersInput) {
            litersInput.value = (amount / price).toFixed(2);
        } else if (amount && liters && document.activeElement !== priceInput) {
            priceInput.value = (amount / liters).toFixed(3);
        } else if (price && liters && document.activeElement !== amountInput) {
            amountInput.value = (price * liters).toFixed(2);
        }
    }

    [amountInput, priceInput, litersInput].forEach(el => el.addEventListener('input', calc));
}

function getTimestamp(prefix) {
    const dateVal = document.getElementById(`${prefix}-date`).value;
    const timeVal = document.getElementById(`${prefix}-time`).value;
    if (!dateVal) return null;
    return new Date(`${dateVal}T${timeVal || '00:00:00'}`).toISOString();
}

async function fetchSummary() {
    const res = await authFetch('/api/summary');
    if (!res) return;
    const balances = await res.json();
    const container = document.getElementById('balance-grid');
    container.innerHTML = '';

    balances.forEach(b => {
        const div = document.createElement('div');
        div.className = 'balance-item';
        div.innerHTML = `
            <div>
                <a href="driver-trips.html?driverId=${b.driver_id}" 
                   class="driver-link"
                   title="View ${b.name}'s trips">
                    ${b.name}
                </a>
            </div>
            <span class="balance-value ${b.balance >= 0 ? 'positive' : 'negative'}">
                ${b.balance.toFixed(2)} <span style="font-size:0.8rem">${APP_CURRENCY}</span>
            </span>
            <div style="font-size:0.8rem; color: #94a3b8; margin-top:5px;">
                Paid: ${b.paid.toFixed(0)} | Used: ${b.consumed.toFixed(0)}
            </div>
        `;
        container.appendChild(div);
    });
    fetchTolls();
}

async function fetchTolls() {
    const res = await authFetch('/api/tolls');
    if (!res) return;
    const data = await res.json();
    const display = document.getElementById('tolls-balance-display');

    // Make clickable
    display.style.cursor = 'pointer';
    display.style.textDecoration = 'underline';
    display.onclick = () => window.open('tolls-list.html', '_blank');

    display.textContent = `Tolls: ${data.balance.toFixed(2)} ${APP_CURRENCY}`;
}

async function fetchDrivers() {
    const res = await authFetch('/api/drivers');
    if (!res) return;
    const drivers = await res.json();

    // Trip form: checkbox list (mobile-friendly, no Ctrl/Cmd needed)
    const tripDriverList = document.getElementById('trip-driver-list');
    if (tripDriverList) {
        const currentChecked = Array.from(tripDriverList.querySelectorAll('input[name="trip-driver"]:checked')).map(cb => cb.value);
        tripDriverList.innerHTML = '';
        drivers.forEach(d => {
            const label = document.createElement('label');
            label.className = 'driver-checkbox-item';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.name = 'trip-driver';
            cb.value = String(d.id);
            if (currentChecked.includes(String(d.id))) cb.checked = true;
            label.appendChild(cb);
            label.appendChild(document.createTextNode(d.name));
            tripDriverList.appendChild(label);
        });
    }

    const selects = ['fuel-driver', 'pay-payer', 'pay-payee', 'tolls-topup-driver', 'tolls-use-driver'];
    selects.forEach(id => {
        const sel = document.getElementById(id);
        if (!sel) return;
        const currentVal = sel.value ? [sel.value] : [];
        sel.innerHTML = '<option value="">Select Driver</option>';
        drivers.forEach(d => {
            const opt = document.createElement('option');
            opt.value = d.id;
            opt.textContent = d.name;
            sel.appendChild(opt);
        });
        if (currentVal[0]) sel.value = currentVal[0];
    });
}

async function fetchConfig() {
    const res = await authFetch('/api/config');
    if (!res) return;
    const data = await res.json();
    document.getElementById('config-consumption').value = data.avg_consumption;
    const tripInput = document.getElementById('trip-consumption');
    if (tripInput) tripInput.value = data.avg_consumption;

    // Set car meter value (config form and header display)
    const carMeterVal = data.car_meter != null ? parseFloat(data.car_meter) : 0;
    document.getElementById('config-car-meter').value = carMeterVal;
    const carMeterEl = document.getElementById('car-meter-display');
    if (carMeterEl) carMeterEl.textContent = `Odometer: ${carMeterVal.toFixed(1)} km`;

    // Set SMTP values
    document.getElementById('config-smtp-host').value = data.smtp_host || '';
    document.getElementById('config-smtp-port').value = data.smtp_port || '';
    document.getElementById('config-smtp-user').value = data.smtp_user || '';
    document.getElementById('config-smtp-pass').value = ''; // Always clear password field

    APP_CURRENCY = data.currency || APP_CURRENCY_DEFAULT;
    document.getElementById('config-currency').value = data.currency || '';
    document.querySelectorAll('.currency-label').forEach(el => el.textContent = `(${APP_CURRENCY})`);
}

async function handleConfig(e) {
    e.preventDefault();
    const avg_consumption = document.getElementById('config-consumption').value;
    const currency = document.getElementById('config-currency').value;
    const car_meter = document.getElementById('config-car-meter').value;

    const smtp_host = document.getElementById('config-smtp-host').value;
    const smtp_port = document.getElementById('config-smtp-port').value;
    const smtp_user = document.getElementById('config-smtp-user').value;
    const smtp_pass = document.getElementById('config-smtp-pass').value;

    const success = await post('/api/config', {
        avg_consumption,
        currency,
        car_meter,
        smtp_host,
        smtp_port,
        smtp_user,
        smtp_pass
    });

    if (success) {
        fetchConfig();
        fetchFuel();
        alert('Settings Saved');
    }
}

async function handleTestSmtp() {
    const btn = document.getElementById('btn-test-smtp');
    const resultSpan = document.getElementById('smtp-test-result');

    const smtp_host = document.getElementById('config-smtp-host').value;
    const smtp_port = document.getElementById('config-smtp-port').value;
    const smtp_user = document.getElementById('config-smtp-user').value;
    const smtp_pass = document.getElementById('config-smtp-pass').value;

    if (!smtp_host || !smtp_user) {
        resultSpan.textContent = 'Please fill in at least SMTP Host and User.';
        resultSpan.style.color = '#ef4444';
        return;
    }

    btn.disabled = true;
    btn.textContent = 'Testing...';
    resultSpan.textContent = '';

    try {
        const res = await fetch('/api/config/test-smtp', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ smtp_host, smtp_port, smtp_user, smtp_pass })
        });

        const json = await res.json();

        if (res.ok && json.success) {
            resultSpan.textContent = json.message || 'Connection successful!';
            resultSpan.style.color = '#22c55e';
        } else {
            resultSpan.textContent = json.error || 'Test failed.';
            resultSpan.style.color = '#ef4444';
        }
    } catch (err) {
        resultSpan.textContent = 'Network error: ' + err.message;
        resultSpan.style.color = '#ef4444';
    } finally {
        btn.disabled = false;
        btn.textContent = 'Test SMTP';
    }
}

async function fetchFuel() {
    const res = await authFetch('/api/fuel-status');
    if (!res) return;
    const data = await res.json();
    const display = document.getElementById('fuel-price-display');

    display.style.cursor = 'pointer';
    display.style.textDecoration = 'underline';
    display.onclick = () => window.open('fuel-list.html', '_blank');

    const balance = data.balance != null ? parseFloat(data.balance) : 0;
    const rangeKm = data.range_km != null ? parseFloat(data.range_km) : 0;
    if (balance <= 0) {
        display.textContent = `Fuel: 0.00 ${APP_CURRENCY} | 0 km range`;
    } else {
        display.textContent = `Fuel: ${balance.toFixed(2)} ${APP_CURRENCY} | ~${Math.round(rangeKm)} km range`;
    }
}

async function fetchReports() {
    const res = await authFetch('/api/reports');
    if (!res) return;
    const data = await res.json();
    const tbody = document.querySelector('#reports-table tbody');
    tbody.innerHTML = '';

    data.forEach(row => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${row.driver}</td>
            <td>${row.total_fuel_paid.toFixed(2)}</td>
            <td>${row.total_trip_cost.toFixed(2)}</td>
            <td>${row.total_distance.toFixed(2)}</td>
            <td>${row.total_tolls_used.toFixed(2)}</td>
        `;
        tbody.appendChild(tr);
    });
}

async function handleAddTrip(e) {
    e.preventDefault();
    const driverIds = Array.from(document.querySelectorAll('#trip-driver-list input[name="trip-driver"]:checked')).map(cb => cb.value).filter(Boolean);
    if (!driverIds.length) return alert('Select at least one driver.');

    const distanceVal = (document.getElementById('trip-distance').value || '').trim();
    const currentReadVal = (document.getElementById('trip-current-read').value || '').trim();
    if (!distanceVal && !currentReadVal) return alert('Please enter either Distance or Current Read.');

    let totalDistance;
    if (distanceVal) {
        totalDistance = parseFloat(distanceVal);
        if (isNaN(totalDistance)) return alert('Invalid distance.');
    } else {
        const carMeter = parseFloat(document.getElementById('config-car-meter').value) || 0;
        const currentRead = parseFloat(currentReadVal);
        if (isNaN(currentRead)) return alert('Invalid current read.');
        totalDistance = currentRead - carMeter;
        if (totalDistance < 0) return alert(`Current Read must be greater than the car meter (${carMeter} km).`);
    }

    const avg_consumption = document.getElementById('trip-consumption').value;
    const date = getTimestamp('trip');
    const note = (document.getElementById('trip-note').value || '').trim();
    const distancePerDriver = totalDistance / driverIds.length;

    const results = await Promise.all(driverIds.map(id =>
        post('/api/trips', { driver_id: id, distance_km: distancePerDriver, avg_consumption, date, note: note || undefined })
    ));
    if (!results.every(Boolean)) return;

    lastSubmitted.trip = getFormSnapshot('trip');
    e.target.reset();
    fetchConfig();
    fetchSummary();
    fetchFuel();
}

async function handleAddFuel(e) {
    e.preventDefault();
    const driver_id = document.getElementById('fuel-driver').value;
    const amount_paid = document.getElementById('fuel-amount').value;
    const price_per_liter = document.getElementById('fuel-price').value;
    const liters = document.getElementById('fuel-liters').value;
    const date = getTimestamp('fuel');

    if (!price_per_liter && !liters) {
        return alert("Please enter either Price/L OR Liters.");
    }

    const success = await post('/api/fuel', { driver_id, amount_paid, price_per_liter, liters, date });
    if (success) {
        lastSubmitted.fuel = getFormSnapshot('fuel');
        e.target.reset();
        fetchSummary();
        fetchFuel();
    }
}

async function handleTollsTopup(e) {
    e.preventDefault();
    const driver_id = document.getElementById('tolls-topup-driver').value;
    const amount = document.getElementById('tolls-topup-amount').value;
    const date = getTimestamp('tolls-topup');

    const success = await post('/api/tolls/topup', { driver_id, amount, date });
    if (success) {
        lastSubmitted.tollsTopup = getFormSnapshot('tollsTopup');
        e.target.reset();
        fetchSummary();
    }
}

async function handleTollsUsage(e) {
    e.preventDefault();
    const driver_id = document.getElementById('tolls-use-driver').value;
    const amount = document.getElementById('tolls-use-amount').value;
    const description = document.getElementById('tolls-use-desc').value;
    const date = getTimestamp('tolls-use');

    const success = await post('/api/tolls/usage', { driver_id, amount, description, date });
    if (success) {
        lastSubmitted.tollsUse = getFormSnapshot('tollsUse');
        e.target.reset();
        fetchSummary();
    }
}

async function handlePayment(e) {
    e.preventDefault();
    const payer_id = document.getElementById('pay-payer').value;
    const payee_id = document.getElementById('pay-payee').value;
    const amount = document.getElementById('pay-amount').value;
    const date = getTimestamp('pay');

    if (payer_id === payee_id) return alert("Payer and Payee cannot be the same");

    const success = await post('/api/payments', { payer_id, payee_id, amount, date });
    if (success) {
        lastSubmitted.pay = getFormSnapshot('pay');
        e.target.reset();
        fetchSummary();
    }
}



async function handleAddDriver(e) {
    e.preventDefault();
    const name = document.getElementById('new-driver-name').value;
    const email = document.getElementById('new-driver-email').value;

    const success = await post('/api/drivers', { name, email });
    if (success) {
        document.getElementById('new-driver-name').value = '';
        document.getElementById('new-driver-email').value = '';
        fetchDrivers();
        fetchSummary();
    }
}

async function post(url, data) {
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify(data)
        });

        if (res.status === 401) {
            localStorage.removeItem('token');
            window.location.href = 'login.html';
            return false;
        }

        const json = await res.json();

        if (!res.ok || json.error) {
            alert(json.error || 'Unknown error');
            return false;
        }
        return true;
    } catch (err) {
        alert('Network Error: ' + err.message);
        return false;
    }
}

