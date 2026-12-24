/* ==========================================================================
   Loading of every name saved in a Supabase table.

   This file is the same in all the INV apps, so a fix made in one of them can
   simply be copied over the others.

   Only the names are read to fill the list, never the saved invoices. Reading
   the invoices too made every page of the list so heavy that Supabase gave up
   on some of them, and the names of those pages were then reported as "No
   matching data found." although they were saved.

   Three things make sure that a saved name is always found:

   1. The names are read in the order of the name itself, each page starting
      right after the last name of the page before it, until the table has no
      more names to give. So no name is skipped, whatever is saved meanwhile.
   2. A request that fails is tried again, and the loading goes on from where
      it stopped.
   3. Every search is also asked to the table itself, so a name saved a moment
      ago on another computer is found too, and "No matching data found." is
      only ever shown when the table said so.
   ========================================================================== */




/* How many of the newest names are read first, for the fastest possible first paint */
const INV_NAMES_NEWEST_PAGE_SIZE = 300;

/* How many names are read at once after that (Supabase never gives more than 1,000) */
const INV_NAMES_PAGE_SIZE = 1000;

/* How many names are put on the page at once, more of them follow while scrolling */
const INV_NAMES_SHOWN_AT_ONCE = 300;

/* The most names one search brings from the table on top of the loaded ones */
const INV_NAMES_SEARCH_PAGE_SIZE = 200;

/* How long the typing has to rest before the table is asked (in milliseconds) */
const INV_NAMES_SEARCH_DELAY = 350;

/* The year in front of a name is read out of its saved invoice, a few names at a time */
const INV_NAMES_LABELS_AT_ONCE = 20;
const INV_NAMES_LABEL_REQUESTS_AT_ONCE = 2;

/* A list opened again sooner than this is not refreshed (in milliseconds) */
const INV_NAMES_REFRESH_AFTER = 10000;

/* A request without an answer is given up after this long, and a failed one is
   tried again after each of these waits (in milliseconds) */
const INV_NAMES_REQUEST_TIME_LIMIT = 20000;
const INV_NAMES_RETRY_WAITS = [500, 1500, 3000, 6000];




/* Runs a Supabase query until it succeeds, and only throws once every try has failed.
   "buildQuery" is a function because every try needs a query of its own */
const runInvNamesQuery = async (buildQuery) => {
    for (let tryNumber = 0; ; tryNumber++) {
        const requestStopper = new AbortController();
        const requestTimer = setTimeout(() => requestStopper.abort(), INV_NAMES_REQUEST_TIME_LIMIT);
        let queryError;

        try {
            const { data, error } = await buildQuery().abortSignal(requestStopper.signal);
            if (!error) return data || [];
            queryError = error;
        } catch (error) {
            queryError = error;
        } finally {
            clearTimeout(requestTimer);
        }

        if (tryNumber >= INV_NAMES_RETRY_WAITS.length) throw queryError;

        console.warn('⚠️ A Supabase request failed, trying it again:', queryError);
        await new Promise(waited => setTimeout(waited, INV_NAMES_RETRY_WAITS[tryNumber]));
    }
};




/* ==========================================================================
   The animated "Loading Data" status

   It stands in for the "No matching data found." text for as long as names are
   still on their way, so a search never tells the user a name does not exist
   before the table was really asked for it.
   ========================================================================== */

const INV_NAMES_LOADING_INDICATOR_STYLE_ID = 'inv_names_loading_indicator_style';

const addInvNamesLoadingIndicatorStyle = () => {
    if (document.getElementById(INV_NAMES_LOADING_INDICATOR_STYLE_ID)) return;

    const loadingIndicatorStyle = document.createElement('style');
    loadingIndicatorStyle.id = INV_NAMES_LOADING_INDICATOR_STYLE_ID;
    loadingIndicatorStyle.textContent = `
        .inv_names_loading_indicator {
            width: 100%;
            padding: 12px;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 10px;
            direction: ltr;
            font-weight: bold;
            box-sizing: border-box;
        }

        .inv_names_loading_indicator_spinner {
            width: 18px;
            height: 18px;
            flex: none;
            border: 3px solid rgba(0, 0, 0, 0.15);
            border-top-color: rgb(0, 155, 0);
            border-radius: 50%;
            animation: inv_names_loading_indicator_spin 0.8s linear infinite;
        }

        .inv_names_loading_indicator_text {
            animation: inv_names_loading_indicator_fade 1.4s ease-in-out infinite;
        }

        .inv_names_loading_indicator_dots {
            display: inline-flex;
            align-items: center;
            gap: 4px;
        }

        .inv_names_loading_indicator_dots i {
            width: 5px;
            height: 5px;
            border-radius: 50%;
            background-color: currentColor;
            animation: inv_names_loading_indicator_bounce 1.4s ease-in-out infinite;
        }

        .inv_names_loading_indicator_dots i:nth-child(2) { animation-delay: 0.2s; }
        .inv_names_loading_indicator_dots i:nth-child(3) { animation-delay: 0.4s; }

        @keyframes inv_names_loading_indicator_spin {
            to { transform: rotate(360deg); }
        }

        @keyframes inv_names_loading_indicator_fade {
            0%, 100% { opacity: 1; }
            50% { opacity: 0.45; }
        }

        @keyframes inv_names_loading_indicator_bounce {
            0%, 80%, 100% { opacity: 0.25; transform: translateY(0); }
            40% { opacity: 1; transform: translateY(-4px); }
        }

        /* Users who asked their system for less movement only get the fading text */
        @media (prefers-reduced-motion: reduce) {
            .inv_names_loading_indicator_spinner,
            .inv_names_loading_indicator_dots i {
                animation: none;
            }
        }
    `;

    document.head.appendChild(loadingIndicatorStyle);
};


const buildInvNamesLoadingIndicator = () => {
    addInvNamesLoadingIndicatorStyle();

    const loadingIndicator = document.createElement('div');
    loadingIndicator.className = 'inv_names_loading_indicator';
    loadingIndicator.innerHTML = `
        <span class="inv_names_loading_indicator_spinner"></span>
        <span class="inv_names_loading_indicator_text">Loading Data</span>
        <span class="inv_names_loading_indicator_dots"><i></i><i></i><i></i></span>
    `;

    return loadingIndicator;
};




/* ==========================================================================
   Showing the year of the invoice in front of its name ("26__1584 Mr. ...")
   ========================================================================== */

/* The year of the first dated row of a saved invoice. Every row type keeps its
   date in its first <p>, so the optional hotel rows container is not needed */
const getInvoiceYearFromContent = (content) => {
    const savedInvoice = new DOMParser().parseFromString(content || '', 'text/html');
    const savedInvoiceRows = savedInvoice.querySelector('#invoice_company_main_table_div_id')
        ?.querySelectorAll('.invoice_company_row_div_class') || [];

    for (const savedInvoiceRow of savedInvoiceRows) {
        const rowDate = (savedInvoiceRow.querySelector('p')?.textContent || '').replace(/\s+/g, ' ').trim();
        const foundYear = (rowDate.match(/\b(?:19|20)\d{2}\b/g) || [])[0];

        if (foundYear) return foundYear;
    }

    return '';
};


const buildInvoiceNameLabelWithYear = (name, content) => {
    const invoiceYear = getInvoiceYearFromContent(content);

    return invoiceYear ? `${invoiceYear.slice(-2)}__${name}` : name;
};


/* The "26__" is only shown in front of the name, the saved names never hold it */
const cleanInvoiceNameSearchText = (searchText) => searchText.replace(/^\d{2}__/, '');




/* Shown when the names could not be read even after trying again */
const buildInvNamesLoadingFailedNote = (onTryAgain) => {
    addInvNamesLoadingIndicatorStyle();

    const failedNote = document.createElement('div');
    failedNote.className = 'inv_names_loading_indicator';
    failedNote.innerHTML = `
        <span>Could not load all the data, please check the internet.</span>
        <button type="button">Try again</button>
    `;
    failedNote.querySelector('button').onclick = onTryAgain;

    return failedNote;
};




const createInvNamesLoader = ({
    tableName,                          // 'inv_tax_indo'
    contentColumn,                      // 'inv_tax_indo_content'
    orderColumn,                        // 'inv_tax_user_current_date' (newest first)
    containerId,                        // Where the <h3> names are appended
    namesStore,                         // The array holding every loaded name, newest first
    onNameClick,                        // What a click on a name does
    nameDataAttributes = {},            // Extra data attributes to set on every name
    buildNameLabel = null,              // (name, content) => the text shown for a name
    cleanSearchText = (searchText) => searchText,
    decorateNameElement = () => {},     // Applies state that depends on the current page
    isActive = () => true,              // False while another list is using the container
    getSupabaseClient = () => supabase
}) => {

    /* The names, how each one is really saved, its shown text and its <h3> */
    const storedNames = new Map();
    const nameLabels = new Map();
    const nameElements = new Map();

    /* Where the loading of all the names stands */
    let started = false;
    let loadingRun = 0;                 // Tells an old loading apart from the one a reload started
    let lastReadName = null;
    let allNamesLoaded = false;
    let loadingFailed = false;
    let loadingAllNames = null;
    let newestNamesReadAt = 0;

    /* What the list is showing */
    let listedNames = [];
    let shownNamesCount = 0;

    /* The last search the table itself has answered, and the last one it could not answer */
    let searchTimer = null;
    let answeredSearch = '';
    let failedSearch = '';

    const namesWaitingForLabel = new Set();
    let runningLabelRequests = 0;


    const getContainer = () => document.getElementById(containerId);

    /* The search bar of the dropdown the container belongs to (some apps have more than one) */
    const getSearchInput = () => getContainer()
        ?.closest('.searchable_names_dropdown_class')
        ?.querySelector('.search_bar_input_class');




    /* ======================================================================
       Keeping the names
       ====================================================================== */

    /* Tells whether anything new came in. A name that was saved again moves up */
    const storeFetchedNames = (rows) => {
        let somethingChanged = false;

        rows.forEach(row => {
            const name = row.name?.trim();
            if (!name) return;

            const savedAt = row[orderColumn] || '';
            const storedName = storedNames.get(name);

            if (!storedName) {
                /* The saved name can hold spaces around it, and it is only found with them */
                const newName = { name, savedName: row.name, savedAt };
                storedNames.set(name, newName);
                namesStore.push(newName);
                somethingChanged = true;
            } else if (savedAt > storedName.savedAt) {
                storedName.savedName = row.name;
                storedName.savedAt = savedAt;
                /* The invoice was changed, so its year has to be read again */
                nameLabels.delete(name);
                somethingChanged = true;
            }
        });

        if (somethingChanged) {
            namesStore.sort((a, b) => {
                if (a.savedAt !== b.savedAt) return a.savedAt < b.savedAt ? 1 : -1;
                return a.name < b.name ? -1 : 1;
            });
        }

        return somethingChanged;
    };




    /* ======================================================================
       Showing the names
       ====================================================================== */

    /* Every name keeps the same <h3> for the whole session, so a re-render
       never loses what the user already selected */
    const getNameElement = (name) => {
        const storedNameElement = nameElements.get(name);
        if (storedNameElement) return storedNameElement;

        const nameElement = document.createElement("h3");
        nameElement.appendChild(document.createTextNode(nameLabels.get(name) || name));
        nameElement.setAttribute('data-original-name', name);

        Object.entries(nameDataAttributes).forEach(([attributeName, attributeValue]) => {
            nameElement.setAttribute(attributeName, attributeValue);
        });

        nameElement.onclick = function () {
            onNameClick(this);
        };

        nameElements.set(name, nameElement);
        return nameElement;
    };


    /* What the search bar is asking for. A typed year ("26__0374") is kept apart,
       because it belongs to the shown text and the saved names never hold it */
    const readSearch = () => {
        const searchText = (getSearchInput()?.value || '').trim();

        return {
            yearMark: buildNameLabel ? (searchText.match(/^\d{2}__/) || [''])[0] : '',
            words: cleanSearchText(searchText).toLowerCase().split(/\s+/).filter(Boolean)
        };
    };

    const getSearchKey = () => readSearch().words.join(' ');


    /* Follows what is scrolled into view: a name still missing its year, or the end of the
       shown names when there are more of them to show */
    let listObserver = null;

    const observeInList = (element) => {
        if (!listObserver) {
            listObserver = new IntersectionObserver(entries => {
                const seenElements = entries.filter(entry => entry.isIntersecting).map(entry => entry.target);

                seenElements.filter(seenElement => seenElement.tagName === 'H3').forEach(nameElement => {
                    listObserver.unobserve(nameElement);
                    namesWaitingForLabel.add(nameElement.getAttribute('data-original-name'));
                });
                loadWaitingNameLabels();

                if (seenElements.some(seenElement => seenElement.tagName !== 'H3' && seenElement.isConnected)) showMoreNames();
            }, { root: getContainer(), rootMargin: '400px 0px' });
        }

        listObserver.observe(element);
    };


    /* What stands after the last shown name: a mark that brings the next names once it is
       scrolled to, or the status of the loading, or the answer that nothing was found */
    const buildListEnd = () => {
        if (shownNamesCount < listedNames.length) {
            const nextNamesMark = document.createElement('div');
            nextNamesMark.style.cssText = 'width: 100%; height: 1px;';
            return nextNamesMark;
        }

        const tryAgain = () => {
            failedSearch = '';
            loadAllNames();
            askTableForSearch();
            showListEnd();
        };

        if (!allNamesLoaded && !loadingFailed) return buildInvNamesLoadingIndicator();

        const searchKey = getSearchKey();
        const isSearchAnswered = searchKey !== '' && searchKey === answeredSearch;

        /* Nothing was found in the loaded names, but the table was not asked yet */
        if (listedNames.length === 0 && searchKey !== '' && !isSearchAnswered) {
            return searchKey === failedSearch ? buildInvNamesLoadingFailedNote(tryAgain) : buildInvNamesLoadingIndicator();
        }

        if (loadingFailed && !isSearchAnswered) return buildInvNamesLoadingFailedNote(tryAgain);

        if (listedNames.length === 0) {
            const nothingFoundText = document.createElement('p');
            nothingFoundText.textContent = getSearchInput()?.value.trim() ? 'No matching data found.' : 'No data found.';
            return nothingFoundText;
        }

        return null;
    };


    const showListEnd = () => {
        const container = getContainer();
        if (!container || !isActive()) return;

        container.querySelectorAll('.inv_names_list_end_class').forEach(oldListEnd => oldListEnd.remove());

        const listEnd = buildListEnd();
        if (!listEnd) return;

        listEnd.classList.add('inv_names_list_end_class');
        container.appendChild(listEnd);

        if (shownNamesCount < listedNames.length) observeInList(listEnd);
    };


    const showMoreNames = () => {
        const container = getContainer();
        if (!container || !isActive()) return;

        const namesFragment = document.createDocumentFragment();
        const nextNames = listedNames.slice(shownNamesCount, shownNamesCount + INV_NAMES_SHOWN_AT_ONCE);

        nextNames.forEach(name => {
            const nameElement = getNameElement(name);
            decorateNameElement(nameElement, name);
            namesFragment.appendChild(nameElement);
        });

        container.querySelectorAll('.inv_names_list_end_class').forEach(oldListEnd => oldListEnd.remove());
        container.appendChild(namesFragment);
        shownNamesCount += nextNames.length;

        if (buildNameLabel) {
            nextNames.filter(name => !nameLabels.has(name)).forEach(name => observeInList(nameElements.get(name)));
        }

        showListEnd();
    };


    /* Shows the names the search bar is asking for (all of them when it is empty) */
    const applySearchFilter = () => {
        const container = getContainer();
        if (!container || !isActive()) return;

        const { yearMark, words } = readSearch();

        const wantedNames = namesStore.filter(({ name }) => {
            const lowerCasedName = name.toLowerCase();
            if (!words.every(word => lowerCasedName.includes(word))) return false;

            /* A name whose year is not known yet stays until its year is read */
            return !yearMark || !nameLabels.has(name) || nameLabels.get(name).startsWith(yearMark);
        }).map(({ name }) => name);

        /* Names that only joined the end of the list leave the shown ones (and the
           scrolling of the user) alone */
        const isSameStart = shownNamesCount > 0
            && nameElements.get(listedNames[0])?.parentElement === container
            && listedNames.slice(0, shownNamesCount).every((name, index) => name === wantedNames[index]);

        listedNames = wantedNames;

        if (isSameStart) {
            showListEnd();
            return;
        }

        listObserver?.disconnect();
        container.innerHTML = '';
        shownNamesCount = 0;
        showMoreNames();
    };


    /* Called when this list takes the container over from another list */
    const showList = () => {
        const searchInput = getSearchInput();
        if (searchInput) searchInput.value = '';

        shownNamesCount = 0;
        applySearchFilter();
    };


    /* Puts every name back to the unselected look (the hidden ones too) */
    const clearSelection = () => {
        nameElements.forEach(nameElement => {
            nameElement.style.backgroundColor = 'white';
            nameElement.style.color = 'black';
        });
    };




    /* ======================================================================
       Fetching the names
       ====================================================================== */

    const selectNames = () => getSupabaseClient().from(tableName).select(`name, ${orderColumn}`);


    /* The newest names, so the list has something to show right away. It runs again when
       the list is opened later on, to bring what was saved in the meantime */
    const loadNewestNames = async () => {
        const run = loadingRun;
        newestNamesReadAt = Date.now();

        try {
            const rows = await runInvNamesQuery(() => selectNames()
                .order(orderColumn, { ascending: false })
                .limit(INV_NAMES_NEWEST_PAGE_SIZE));

            if (run === loadingRun && storeFetchedNames(rows)) applySearchFilter();
        } catch (error) {
            /* The loading of all the names reads these too, and it reports the failure */
            console.error(`❌ Error fetching the newest names of "${tableName}" from Supabase:`, error);
        }
    };


    /* Reads every name of the table. Answers true once all of them are here, or false when
       it had to give up, and calling it again then goes on from the last name it read */
    const loadAllNames = () => {
        if (loadingAllNames) return loadingAllNames;

        const run = loadingRun;
        loadingFailed = false;

        const readEveryPage = async () => {
            try {
                while (true) {
                    const rows = await runInvNamesQuery(() => {
                        const namesLeft = lastReadName === null ? selectNames() : selectNames().gt('name', lastReadName);
                        return namesLeft.order('name', { ascending: true }).limit(INV_NAMES_PAGE_SIZE);
                    });

                    /* A reload started meanwhile, so its answer is the one that counts */
                    if (run !== loadingRun) return loadAllNames();

                    /* Only an empty page ends the loading, a short one can just be a limit of the server */
                    if (rows.length === 0) break;

                    lastReadName = rows[rows.length - 1].name;
                    if (storeFetchedNames(rows)) applySearchFilter();
                }

                allNamesLoaded = true;
            } catch (error) {
                if (run !== loadingRun) return loadAllNames();

                console.error(`❌ Error fetching the saved names of "${tableName}" from Supabase:`, error);
                loadingFailed = true;
                loadingAllNames = null;
            }

            applySearchFilter();
            return allNamesLoaded;
        };

        loadingAllNames = readEveryPage();
        return loadingAllNames;
    };


    /* Asks the table itself for what is typed in the search bar */
    const askTableForSearch = async () => {
        const { words } = readSearch();
        const searchKey = words.join(' ');
        if (!searchKey || searchKey === answeredSearch) return;

        const run = loadingRun;
        let isAnswered = false;

        try {
            const rows = await runInvNamesQuery(() => words
                .reduce((query, word) => query.ilike('name', `%${word.replace(/[\\%_]/g, '\\$&')}%`), selectNames())
                .order(orderColumn, { ascending: false })
                .limit(INV_NAMES_SEARCH_PAGE_SIZE));

            if (run !== loadingRun) return;

            storeFetchedNames(rows);
            isAnswered = true;
        } catch (error) {
            console.error(`❌ Error searching "${tableName}" in Supabase:`, error);
        }

        /* The search bar may be asking for something else by now */
        if (searchKey === getSearchKey()) {
            answeredSearch = isAnswered ? searchKey : '';
            failedSearch = isAnswered ? '' : searchKey;
        }

        applySearchFilter();
    };


    /* Reads the invoices of the names in view, only to show their year in front of them.
       A year that could not be read is tried again the next time its name is shown */
    const loadWaitingNameLabels = async () => {
        if (namesWaitingForLabel.size === 0 || runningLabelRequests >= INV_NAMES_LABEL_REQUESTS_AT_ONCE) return;

        const run = loadingRun;
        const names = [...namesWaitingForLabel].slice(0, INV_NAMES_LABELS_AT_ONCE);
        names.forEach(name => namesWaitingForLabel.delete(name));

        runningLabelRequests++;
        /* The rest of the waiting names do not have to wait for this request */
        loadWaitingNameLabels();

        try {
            /* Every name is put in quotes, so the commas and the brackets in it are part of it */
            const quotedNames = names.map(name =>
                `"${(storedNames.get(name)?.savedName || name).replace(/[\\"]/g, '\\$&')}"`);

            const rows = await runInvNamesQuery(() => getSupabaseClient()
                .from(tableName)
                .select(`name, ${contentColumn}`)
                .filter('name', 'in', `(${quotedNames.join(',')})`));

            if (run === loadingRun) {
                rows.forEach(row => {
                    const name = row.name.trim();
                    const nameLabel = buildNameLabel(name, row[contentColumn]);
                    nameLabels.set(name, nameLabel);

                    /* Only the text is changed, the order number of a selected name stays on it */
                    const nameElement = nameElements.get(name);
                    if (nameElement) nameElement.firstChild.nodeValue = nameLabel;
                });

                if (readSearch().yearMark) applySearchFilter();
            }
        } catch (error) {
            console.error(`❌ Error fetching the years of the names of "${tableName}" from Supabase:`, error);
        }

        runningLabelRequests--;
        loadWaitingNameLabels();
    };


    const start = () => {
        if (started) return;
        started = true;

        applySearchFilter();
        loadNewestNames();
        return loadAllNames();
    };


    /* Reads the saved content of one name only when it is really needed */
    const fetchContentForName = async (name) => {
        try {
            /* The same name can be saved twice, and the last saved one is the wanted one */
            const rows = await runInvNamesQuery(() => getSupabaseClient()
                .from(tableName)
                .select(contentColumn)
                .eq('name', storedNames.get(name)?.savedName || name)
                .order(orderColumn, { ascending: false })
                .limit(1));

            return rows[0]?.[contentColumn]?.trim() || null;
        } catch (error) {
            console.error(`❌ Error fetching the saved content of "${name}" from Supabase:`, error);
            return null;
        }
    };


    /* Fetches the whole table again (used after a new invoice was saved) */
    const reload = () => {
        loadingRun++;
        started = false;
        lastReadName = null;
        allNamesLoaded = false;
        loadingFailed = false;
        loadingAllNames = null;
        listedNames = [];
        shownNamesCount = 0;
        answeredSearch = '';
        failedSearch = '';
        storedNames.clear();
        nameLabels.clear();
        /* The shown text is built again, so the names are built again too */
        nameElements.clear();
        namesWaitingForLabel.clear();
        namesStore.length = 0;

        return start();
    };




    const searchInput = getSearchInput();
    if (searchInput) {
        searchInput.addEventListener('input', (event) => {
            if (!isActive()) return;

            /* The other search bars of the page hide the options that do not hold the typed
               text. This list is already filtered, and that would hide the names whose year
               is still on its way */
            event.stopImmediatePropagation();

            /* Only the search on screen counts as answered, so typing it again asks again */
            if (getSearchKey() !== answeredSearch) answeredSearch = '';

            applySearchFilter();
            if (loadingFailed) loadAllNames();

            clearTimeout(searchTimer);
            searchTimer = setTimeout(askTableForSearch, INV_NAMES_SEARCH_DELAY);
        });
    } else {
        console.error(`❌ Could not find the search bar of #${containerId}`);
    }


    /* Opening the list goes on with a loading that failed, and brings what is new */
    const refreshOpenedList = () => {
        if (!started || !isActive()) return;

        if (loadingFailed) {
            loadAllNames();
            showListEnd();
        }
        if (Date.now() - newestNamesReadAt > INV_NAMES_REFRESH_AFTER) loadNewestNames();
    };

    if (getContainer()) {
        new IntersectionObserver(entries => {
            if (entries[entries.length - 1].isIntersecting) refreshOpenedList();
        }).observe(getContainer());
    }

    window.addEventListener('online', refreshOpenedList);


    return {
        start,
        reload,
        showList,
        clearSelection,
        applySearchFilter,
        fetchContentForName,
        getAllNameElements: () => [...nameElements.values()],
        /* Answers false when some names could not be loaded even after trying again */
        whenAllNamesLoaded: loadAllNames
    };
};
