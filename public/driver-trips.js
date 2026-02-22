
let APP_CURRENCY = 'USD';
let CURRENT_DRIVER_ID = null;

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

    // Get driverId from URL parameters
    const urlParams = new URLSearchParams(window.location.search);
    const driverId = urlParams.get('driverId');
    CURRENT_DRIVER_ID = driverId;

    if (!driverId) {
        document.getElementById('loading').innerHTML = '<div style="color: var(--danger);">Error: No driver ID specified</div>';
        return;
    }

    // Setup Delete Driver Button
    const btnDeleteDriver = document.getElementById('btn-delete-driver');
    btnDeleteDriver.style.display = 'block';
    btnDeleteDriver.onclick = deleteDriver;

    try {
        // Fetch config for currency
        const configRes = await fetch('/api/config', { headers: getAuthHeaders() });
        if (configRes.status === 401) return checkAuth();
        const config = await configRes.json();
        APP_CURRENCY = config.currency || 'USD';

        // Fetch driver info
        const driversRes = await fetch('/api/drivers', { headers: getAuthHeaders() });
        if (driversRes.status === 401) return checkAuth();
        const drivers = await driversRes.json();
        const driver = drivers.find(d => d.id == driverId);

        if (!driver) {
            document.getElementById('loading').innerHTML = '<div style="color: var(--danger);">Error: Driver not found</div>';
            return;
        }

        document.getElementById('driver-name').textContent = `${driver.name}'s Trips`;

        // Inject Pagination Controls into Header
        setupPaginationControls();

        // Fetch trips
        fetchTrips();

    } catch (error) {
        document.getElementById('loading').innerHTML = `<div style="color: var(--danger);">Error: ${error.message}</div>`;
    }
});

function setupPaginationControls() {
    const headerDiv = document.querySelector('.trips-header');

    // Create controls container
    const controlsDiv = document.createElement('div');
    controlsDiv.className = 'controls-row';
    controlsDiv.style.marginTop = '15px';
    controlsDiv.style.display = 'flex';
    controlsDiv.style.justifyContent = 'space-between';
    controlsDiv.style.alignItems = 'center';

    controlsDiv.innerHTML = `
        <select id="trips-limit" onchange="changeLimit()">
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

    headerDiv.appendChild(controlsDiv);

    // Add styles if not present (inline for now to avoid css file edit mess)
    const style = document.createElement('style');
    style.innerHTML = `
        .controls-row select { padding: 5px; border-radius: 4px; background: var(--card-bg); color: var(--text-primary); border: 1px solid rgba(255,255,255,0.2); }
        .pagination-controls button { padding: 5px 10px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.2); background: rgba(255,255,255,0.05); color: var(--text-primary); cursor: pointer; }
        .pagination-controls button:disabled { opacity: 0.5; cursor: not-allowed; }
    `;
    document.head.appendChild(style);
}

window.changeLimit = function () {
    state.limit = parseInt(document.getElementById('trips-limit').value);
    state.page = 1;
    fetchTrips();
};

window.changePage = function (delta) {
    const newPage = state.page + delta;
    if (newPage >= 1 && newPage <= state.totalPages) {
        state.page = newPage;
        fetchTrips();
    }
};

async function fetchTrips() {
    try {
        const { page, limit } = state;
        const tripsRes = await fetch(`/api/drivers/${CURRENT_DRIVER_ID}/trips?page=${page}&limit=${limit}`, {
            headers: getAuthHeaders()
        });

        if (tripsRes.status === 401) return checkAuth();

        const result = await tripsRes.json();

        // Handle both paginated and non-paginated responses (fallback)
        const trips = result.data || result;
        const pagination = result.pagination || { page: 1, limit: trips.length, totalPages: 1 };

        state.page = pagination.page;
        state.limit = pagination.limit;
        state.totalPages = pagination.totalPages;

        updatePaginationUI();

        document.getElementById('loading').style.display = 'none';

        if (trips.length === 0) {
            document.getElementById('empty-state').style.display = 'block';
            document.getElementById('trips-container').style.display = 'none';
            updateStats([]);
            return;
        }

        document.getElementById('empty-state').style.display = 'none';

        // Note: Stats might be misleading if we only sum current page. 
        // Ideally backend should return total stats. For now, we update stats based on visible rows.
        updateStats(trips);

        renderTrips(trips);
        document.getElementById('trips-container').style.display = 'block';
    } catch (e) {
        console.error("Error fetching trips:", e);
    }
}

function updatePaginationUI() {
    document.getElementById('page-info').textContent = `Page ${state.page} of ${state.totalPages}`;
    document.getElementById('btn-prev').disabled = state.page <= 1;
    document.getElementById('btn-next').disabled = state.page >= state.totalPages;
}

function updateStats(trips) {
    const totalTrips = trips.length;
    const totalDistance = trips.reduce((sum, t) => sum + parseFloat(t.distance_km), 0);
    const totalCost = trips.reduce((sum, t) => sum + parseFloat(t.cost), 0);
    const avgConsumption = totalTrips > 0 ? trips.reduce((sum, t) => sum + parseFloat(t.avg_consumption), 0) / totalTrips : 0;

    // Note: These are "Page Stats" now, not Total Stats.
    // To fix this, we'd need a separate endpoint for Summary Stats.
    // For now, we'll label them as is or leave effectively as "Page Summary".

    document.getElementById('total-trips').textContent = totalTrips;
    document.getElementById('total-distance').textContent = `${totalDistance.toFixed(1)} km`;
    document.getElementById('total-cost').textContent = `${totalCost.toFixed(2)} ${APP_CURRENCY}`;
    document.getElementById('avg-consumption').textContent = `${avgConsumption.toFixed(2)} L/100km`;
}

function renderTrips(trips) {
    const tableBody = document.getElementById('trips-table-body');
    const cardsContainer = document.getElementById('trips-cards');

    tableBody.innerHTML = '';
    cardsContainer.innerHTML = '';

    function escapeHtml(s) {
        if (!s) return '';
        const div = document.createElement('div');
        div.textContent = s;
        return div.innerHTML;
    }

    trips.forEach(trip => {
        const date = new Date(trip.timestamp);
        const formattedDate = date.toLocaleDateString();
        const formattedTime = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        // Table row (desktop)
        const row = document.createElement('tr');
        row.innerHTML = `
            <td>${formattedDate}<br><small style="color: var(--text-secondary);">${formattedTime}</small>${trip.note ? `<br><small style="color: var(--text-secondary);">${escapeHtml(trip.note)}</small>` : ''}</td>
            <td>${parseFloat(trip.distance_km).toFixed(1)} km</td>
            <td>${parseFloat(trip.avg_consumption).toFixed(2)} L/100km</td>
            <td>${parseFloat(trip.liters_used).toFixed(2)} L</td>
            <td>${parseFloat(trip.price_per_liter).toFixed(3)} ${APP_CURRENCY}</td>
            <td><strong>${parseFloat(trip.cost).toFixed(2)} ${APP_CURRENCY}</strong></td>
            <td><button class="btn-delete-row" onclick="deleteTrip(${trip.id})">Delete</button></td>
        `;
        tableBody.appendChild(row);

        // Card (mobile)
        const card = document.createElement('div');
        card.className = 'trip-card';
        card.innerHTML = `
            <div class="trip-card-row">
                <span class="trip-card-label">Date & Time</span>
                <span class="trip-card-value">${formattedDate} ${formattedTime}</span>
            </div>
            <div class="trip-card-row">
                <span class="trip-card-label">Distance</span>
                <span class="trip-card-value">${parseFloat(trip.distance_km).toFixed(1)} km</span>
            </div>
            <div class="trip-card-row">
                <span class="trip-card-label">Consumption</span>
                <span class="trip-card-value">${parseFloat(trip.avg_consumption).toFixed(2)} L/100km</span>
            </div>
            <div class="trip-card-row">
                <span class="trip-card-label">Liters Used</span>
                <span class="trip-card-value">${parseFloat(trip.liters_used).toFixed(2)} L</span>
            </div>
            <div class="trip-card-row">
                <span class="trip-card-label">Price/L</span>
                <span class="trip-card-value">${parseFloat(trip.price_per_liter).toFixed(3)} ${APP_CURRENCY}</span>
            </div>
            <div class="trip-card-row">
                <span class="trip-card-label">Cost</span>
                <span class="trip-card-value" style="color: var(--accent-green); font-size: 1.1rem;">${parseFloat(trip.cost).toFixed(2)} ${APP_CURRENCY}</span>
            </div>
            <div class="trip-card-row">
                <span class="trip-card-label">Note</span>
                <span class="trip-card-value">${escapeHtml(trip.note)}</span>
            </div>
            <div style="text-align:right; margin-top:10px;">
                <button class="btn-delete-row" onclick="deleteTrip(${trip.id})">Delete Trip</button>
            </div>
        `;
        cardsContainer.appendChild(card);
    });
}

window.deleteTrip = async function (id) {
    if (!confirm('Are you sure you want to delete this trip record?')) return;
    try {
        const res = await fetch(`/api/trips/${id}`, {
            method: 'DELETE',
            headers: getAuthHeaders()
        });

        if (res.status === 401) return checkAuth();

        if (res.ok) {
            fetchTrips(); // Refresh list & stats
            // Refresh the main window's car meter if it exists
            if (window.opener && !window.opener.closed) {
                window.opener.fetchConfig();
            }
        } else {
            alert('Failed to delete trip.');
        }
    } catch (err) {
        alert('Error deleting trip: ' + err.message);
    }
};

async function deleteDriver() {
    if (!confirm('WARNING: Are you sure you want to delete this driver? ALL their history may be lost or disconnected!')) return;

    try {
        const res = await fetch(`/api/drivers/${CURRENT_DRIVER_ID}`, {
            method: 'DELETE',
            headers: getAuthHeaders()
        });

        if (res.status === 401) return checkAuth();

        const json = await res.json();

        if (res.ok) {
            alert('Driver deleted successfully.');
            window.close(); // Close this tab
        } else {
            alert('Error: ' + (json.error || 'Failed to delete driver'));
        }
    } catch (err) {
        alert('Error: ' + err.message);
    }
}

