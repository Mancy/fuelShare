let APP_CURRENCY = 'USD';

// State management
const state = {
    usage: { page: 1, limit: 50, totalPages: 1 },
    topups: { page: 1, limit: 50, totalPages: 1 },
    currentTab: 'usage' // 'usage' or 'topups'
};

// Auth Helpers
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

document.addEventListener('DOMContentLoaded', async () => {
    checkAuth();

    await fetchConfig();
    // Use URL hash to set initial tab if present
    if (window.location.hash === '#topups') {
        switchTab('topups');
    } else {
        fetchData('usage');
    }
});

async function fetchConfig() {
    try {
        const res = await fetch('/api/config', { headers: getAuthHeaders() });
        if (res.status === 401) return checkAuth();
        const data = await res.json();
        if (data.currency) APP_CURRENCY = data.currency;
    } catch (e) { console.error(e); }
}

function switchTab(tab) {
    state.currentTab = tab;

    // Update UI tabs
    document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
    document.getElementById(`tab-${tab}`).classList.add('active');

    // Update UI sections
    document.getElementById('section-usage').style.display = tab === 'usage' ? 'block' : 'none';
    document.getElementById('section-topups').style.display = tab === 'topups' ? 'block' : 'none';

    // Fetch data if needed (or always refresh)
    fetchData(tab);
}

function changeLimit(tab) {
    const newLimit = document.getElementById(`${tab}-limit`).value;
    state[tab].limit = parseInt(newLimit);
    state[tab].page = 1; // Reset to page 1
    fetchData(tab);
}

function changePage(tab, delta) {
    const newPage = state[tab].page + delta;
    if (newPage >= 1 && newPage <= state[tab].totalPages) {
        state[tab].page = newPage;
        fetchData(tab);
    }
}

async function fetchData(tab) {
    const { page, limit } = state[tab];
    const endpoint = tab === 'usage' ? '/api/tolls/usage' : '/api/tolls/topups';

    try {
        document.getElementById('loading').style.display = 'block';
        document.getElementById('content').style.display = 'none';

        const res = await fetch(`${endpoint}?page=${page}&limit=${limit}`, {
            headers: getAuthHeaders()
        });

        if (res.status === 401) return checkAuth();

        const result = await res.json();

        document.getElementById('loading').style.display = 'none';
        document.getElementById('content').style.display = 'block';

        // Update pagination state
        state[tab].totalPages = result.pagination.totalPages;
        updatePaginationControls(tab);

        // Render data
        if (tab === 'usage') {
            renderUsage(result.data);
        } else {
            renderTopups(result.data);
        }

    } catch (err) {
        console.error(err);
        document.getElementById('loading').style.display = 'none';
        document.getElementById('error').textContent = 'Error loading data';
        document.getElementById('error').style.display = 'block';
    }
}

function updatePaginationControls(tab) {
    const { page, totalPages } = state[tab];
    document.getElementById(`${tab}-page-info`).textContent = `Page ${page} of ${totalPages || 1}`;
    document.getElementById(`${tab}-prev`).disabled = page <= 1;
    document.getElementById(`${tab}-next`).disabled = page >= totalPages;
}

function renderUsage(data) {
    const tbody = document.getElementById('usage-table-body');
    const mobileList = document.getElementById('usage-mobile-list');
    tbody.innerHTML = '';
    mobileList.innerHTML = '';

    if (data.length === 0) {
        mobileList.innerHTML = '<div style="text-align:center; padding:20px;">No usage records found.</div>';
        return;
    }

    data.forEach(entry => {
        const date = new Date(entry.timestamp).toLocaleString();

        // Desktop
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${date}</td>
            <td>${entry.driver_name}</td>
            <td>${entry.description || '-'}</td>
            <td>${parseFloat(entry.amount).toFixed(2)} ${APP_CURRENCY}</td>
            <td><button class="btn-delete" onclick="deleteEntry('usage', ${entry.id})">Delete</button></td>
        `;
        tbody.appendChild(tr);

        // Mobile
        const card = document.createElement('div');
        card.className = 'mobile-card';
        card.innerHTML = `
            <div class="mobile-row"><span class="label">Date</span> <span class="value">${date}</span></div>
            <div class="mobile-row"><span class="label">Driver</span> <span class="value">${entry.driver_name}</span></div>
            <div class="mobile-row"><span class="label">Desc</span> <span class="value">${entry.description || '-'}</span></div>
            <div class="mobile-row"><span class="label">Amount</span> <span class="value" style="color:var(--accent-orange)">${parseFloat(entry.amount).toFixed(2)} ${APP_CURRENCY}</span></div>
            <div style="text-align:right; margin-top:10px;">
                <button class="btn-delete" onclick="deleteEntry('usage', ${entry.id})">Delete</button>
            </div>
        `;
        mobileList.appendChild(card);
    });
}

function renderTopups(data) {
    const tbody = document.getElementById('topups-table-body');
    const mobileList = document.getElementById('topups-mobile-list');
    tbody.innerHTML = '';
    mobileList.innerHTML = '';

    if (data.length === 0) {
        mobileList.innerHTML = '<div style="text-align:center; padding:20px;">No top-up records found.</div>';
        return;
    }

    data.forEach(entry => {
        const date = new Date(entry.timestamp).toLocaleString();

        // Desktop
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${date}</td>
            <td>${entry.driver_name}</td>
            <td>${parseFloat(entry.amount).toFixed(2)} ${APP_CURRENCY}</td>
            <td><button class="btn-delete" onclick="deleteEntry('topups', ${entry.id})">Delete</button></td>
        `;
        tbody.appendChild(tr);

        // Mobile
        const card = document.createElement('div');
        card.className = 'mobile-card';
        card.innerHTML = `
            <div class="mobile-row"><span class="label">Date</span> <span class="value">${date}</span></div>
            <div class="mobile-row"><span class="label">Driver</span> <span class="value">${entry.driver_name}</span></div>
            <div class="mobile-row"><span class="label">Amount</span> <span class="value" style="color:var(--accent-green)">${parseFloat(entry.amount).toFixed(2)} ${APP_CURRENCY}</span></div>
            <div style="text-align:right; margin-top:10px;">
                <button class="btn-delete" onclick="deleteEntry('topups', ${entry.id})">Delete</button>
            </div>
        `;
        mobileList.appendChild(card);
    });
}

window.deleteEntry = async function (type, id) {
    const confirmMsg = type === 'usage'
        ? 'Delete this usage record? Balance will increase.'
        : 'Delete this top-up? Balance will decrease.';

    if (!confirm(confirmMsg)) return;

    try {
        const endpoint = type === 'usage' ? `/api/tolls/usage/${id}` : `/api/tolls/topups/${id}`;
        const res = await fetch(endpoint, {
            method: 'DELETE',
            headers: getAuthHeaders()
        });

        if (res.status === 401) return checkAuth();

        if (res.ok) {
            fetchData(type);
        } else {
            alert('Failed to delete entry');
        }
    } catch (err) {
        alert('Error deleting entry');
    }
};
