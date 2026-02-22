let APP_CURRENCY = 'USD';

// Pagination State
const state = {
    page: 1,
    limit: 50,
    totalPages: 1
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

    // Inject Pagination Controls into Header
    setupPaginationControls();

    fetchFuel();
});

async function fetchConfig() {
    try {
        const res = await fetch('/api/config', { headers: getAuthHeaders() });
        if (res.status === 401) return checkAuth();
        const data = await res.json();
        if (data.currency) APP_CURRENCY = data.currency;
    } catch (e) { console.error(e); }
}

function setupPaginationControls() {
    const headerDiv = document.querySelector('.page-header');

    // Create controls container
    const controlsDiv = document.createElement('div');
    controlsDiv.className = 'controls-row';
    // Style similar to driver-trips
    controlsDiv.style.display = 'flex';
    controlsDiv.style.gap = '15px';
    controlsDiv.style.alignItems = 'center';

    controlsDiv.innerHTML = `
        <select id="fuel-limit" onchange="changeLimit()">
            <option value="10">10 per page</option>
            <option value="25">25 per page</option>
            <option value="50" selected>50 per page</option>
            <option value="100">100 per page</option>
        </select>
        <div class="pagination-controls" style="display:flex; gap:10px; align-items:center;">
            <button onclick="changePage(-1)" id="btn-prev" disabled>&lt; Prev</button>
            <span id="page-info">Page 1 of 1</span>
            <button onclick="changePage(1)" id="btn-next" disabled>Next &gt;</button>
        </div>
    `;

    // Insert after the title/back button container (actually inside page-header might crowd it, let's put it below)
    // The page-header is flex row. If we append, it goes to the right or messes up if space is tight.
    // Let's insert it AFTER page-header to be safe and consistent with layout flow.
    headerDiv.insertAdjacentElement('afterend', controlsDiv);
    controlsDiv.style.marginBottom = '20px'; // Add spacing

    // Add styles if not present
    if (!document.getElementById('pagination-styles')) {
        const style = document.createElement('style');
        style.id = 'pagination-styles';
        style.innerHTML = `
            .controls-row select { padding: 5px; border-radius: 4px; background: var(--card-bg); color: var(--text-primary); border: 1px solid rgba(255,255,255,0.2); }
            .pagination-controls button { padding: 5px 10px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.2); background: rgba(255,255,255,0.05); color: var(--text-primary); cursor: pointer; }
            .pagination-controls button:disabled { opacity: 0.5; cursor: not-allowed; }
            .controls-row { justify-content: flex-end; } /* Right align controls */
        `;
        document.head.appendChild(style);
    }
}

window.changeLimit = function () {
    state.limit = parseInt(document.getElementById('fuel-limit').value);
    state.page = 1;
    fetchFuel();
};

window.changePage = function (delta) {
    const newPage = state.page + delta;
    if (newPage >= 1 && newPage <= state.totalPages) {
        state.page = newPage;
        fetchFuel();
    }
};

async function fetchFuel() {
    try {
        const { page, limit } = state;
        const res = await fetch(`/api/fuel?page=${page}&limit=${limit}`, {
            headers: getAuthHeaders()
        });

        if (res.status === 401) return checkAuth();

        const result = await res.json();

        // Handle both paginated and non-paginated responses
        const entries = result.data || result;
        const pagination = result.pagination || { page: 1, limit: entries.length, totalPages: 1 };

        state.page = pagination.page;
        state.limit = pagination.limit;
        state.totalPages = pagination.totalPages;

        updatePaginationUI();

        document.getElementById('loading').style.display = 'none';
        document.getElementById('content').style.display = 'block';

        const tbody = document.getElementById('table-body');
        const mobileList = document.getElementById('mobile-list');
        tbody.innerHTML = '';
        mobileList.innerHTML = '';

        if (entries.length === 0) {
            mobileList.innerHTML = '<div style="text-align:center; padding:20px;">No entries found.</div>';
            return;
        }

        entries.forEach(entry => {
            const date = new Date(entry.timestamp).toLocaleString();

            // Desktop Row
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${date}</td>
                <td>${entry.driver_name}</td>
                <td>${entry.amount_paid.toFixed(2)} ${APP_CURRENCY}</td>
                <td>${entry.price_per_liter.toFixed(3)}</td>
                <td>${entry.liters.toFixed(2)} L</td>
                <td><button class="btn-delete" onclick="deleteEntry(${entry.id})">Delete</button></td>
            `;
            tbody.appendChild(tr);

            // Mobile Card
            const card = document.createElement('div');
            card.className = 'mobile-card';
            card.innerHTML = `
                <div class="mobile-row"><span class="label">Date</span> <span class="value">${date}</span></div>
                <div class="mobile-row"><span class="label">Driver</span> <span class="value">${entry.driver_name}</span></div>
                <div class="mobile-row"><span class="label">Amount</span> <span class="value" style="color:var(--accent-green)">${entry.amount_paid.toFixed(2)} ${APP_CURRENCY}</span></div>
                <div class="mobile-row"><span class="label">Price/L</span> <span class="value">${entry.price_per_liter.toFixed(3)}</span></div>
                <div class="mobile-row"><span class="label">Liters</span> <span class="value">${entry.liters.toFixed(2)} L</span></div>
                <div style="text-align:right; margin-top:10px;">
                    <button class="btn-delete" onclick="deleteEntry(${entry.id})">Delete</button>
                </div>
            `;
            mobileList.appendChild(card);
        });

    } catch (err) {
        document.getElementById('loading').textContent = 'Error loading data';
    }
}

function updatePaginationUI() {
    document.getElementById('page-info').textContent = `Page ${state.page} of ${state.totalPages}`;
    document.getElementById('btn-prev').disabled = state.page <= 1;
    document.getElementById('btn-next').disabled = state.page >= state.totalPages;
}

window.deleteEntry = async function (id) {
    if (!confirm('Are you sure you want to delete this fuel entry? This affects balances.')) return;

    try {
        const res = await fetch(`/api/fuel/${id}`, {
            method: 'DELETE',
            headers: getAuthHeaders()
        });

        if (res.status === 401) return checkAuth();

        if (res.ok) {
            fetchFuel(); // Refresh list
        } else {
            alert('Failed to delete entry');
        }
    } catch (err) {
        alert('Error deleting entry');
    }
};
