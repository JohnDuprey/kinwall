// Fragments are not sent to the server. Carry one to the app shell without a preview lookup.
const hash = location.hash
location.replace('/' + (hash.startsWith('#/stay-link?') ? hash : '#/stay-link'))
