// Entry file for hosts that start one file (Hostinger). The backend reads .env and
// prisma/ from its own folder, so switch there first.
const path = require('path');

process.chdir(path.join(__dirname, 'backend'));
require('./backend/dist/server.js');
