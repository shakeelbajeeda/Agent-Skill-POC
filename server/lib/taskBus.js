const EventEmitter = require('events');

/**
 * Global bus for broadcasting events from remote machines back to the user's chat stream.
 */
class TaskBus extends EventEmitter {
    constructor() {
        super();
        this.setMaxListeners(100);
    }
}

const taskBus = new TaskBus();

module.exports = taskBus;
