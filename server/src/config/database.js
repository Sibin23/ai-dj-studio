const mongoose = require('mongoose');
const config = require('./env');

const connection = mongoose.createConnection();
let connectPromise;

async function connectDatabase() {
  if (connection.readyState === 1) {
    return connection;
  }

  if (!connectPromise) {
    connectPromise = connection.openUri(config.mongoUri, {
      maxPoolSize: 20,
      minPoolSize: 2,
      serverSelectionTimeoutMS: 10000,
    }).then(() => connection).catch((error) => {
      connectPromise = undefined;
      throw error;
    });
  }

  return connectPromise;
}

module.exports = { connection, connectDatabase };
