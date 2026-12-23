import { createTablesIfEmpty } from '../services/setupDatabase.js';

createTablesIfEmpty()
  .then((made) => console.log(made ? 'Tables created.' : 'Database already has tables; nothing changed.'))
  .catch((err) => {
    console.error('Failed to create tables:', err);
    process.exit(1);
  });
