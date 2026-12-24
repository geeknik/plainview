function setupSearch(inputId, resultsContainerId) {
    const resultsContainer = document.getElementById(resultsContainerId);
    document.getElementById(inputId).addEventListener('input', function (e) {
        const searchQuery = e.target.value.toLowerCase();
        const rows = resultsContainer.children;
        for (let i = 0; i < rows.length; i++) {
            const elem = rows[i];
            const text = elem.textContent.toLowerCase();
            elem.style.display = text.includes(searchQuery) ? '' : 'none';
        }
    });
}

setupSearch('search-endpoints', 'endpoints-results');
setupSearch('search-secrets', 'secrets-results');
setupSearch('search-params', 'params-results');
