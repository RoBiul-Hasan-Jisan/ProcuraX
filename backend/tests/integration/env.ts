process.env.NODE_ENV = 'test';
process.env.ML_MODE = 'builtin';
process.env.BOOTSTRAP_ADMIN_EMAIL = 'boss@example.com';
process.env.UPLOAD_DIR = require('node:path').join(require('node:os').tmpdir(), 'procurax-int-uploads');
