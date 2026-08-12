export function synchronizerReport(mode, status = 'unchanged') {
  return {
    status,
    mode,
    summary: 'No candidate changes were required.',
    programChanges: [],
    implementationChanges: [],
    preservedImplementationDetails: [],
    sharedDefinitionProposals: [],
    diagnostics: [],
    verificationPerformed: [],
    verificationStillRequired: [],
  };
}

export function waitForRunState(run, expected) {
  return new Promise((resolve) => {
    let unsubscribe = () => {};
    unsubscribe = run.onState((state) => {
      if (state.status !== expected) return;
      unsubscribe();
      resolve(state);
    });
  });
}

const INSTALLED_RESPONSE_SCHEMA_OMISSIONS = new Set([
  '$schema',
  '$id',
  '$comment',
  'title',
  'oneOf',
  'allOf',
  'dependentRequired',
  'dependentSchemas',
  'if',
  'then',
  'else',
  'not',
  'default',
  'examples',
  'format',
  'maxItems',
  'maxLength',
  'maximum',
  'minItems',
  'minLength',
  'minimum',
  'multipleOf',
  'pattern',
  'uniqueItems',
]);

/**
 * Mirrors the installed Codex response-schema subset exercised by Genesis.
 * It deliberately validates the exact turn/start value, after the strict
 * controller schema has been projected, rather than weakening that schema.
 */
export function assertInstalledCodexResponseSchema(value, location = '$') {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      assertInstalledCodexResponseSchema(entry, `${location}[${index}]`);
    });
    return value;
  }
  if (value === null || typeof value !== 'object') return value;
  for (const keyword of INSTALLED_RESPONSE_SCHEMA_OMISSIONS) {
    if (!Object.hasOwn(value, keyword)) continue;
    throw Object.assign(
      new Error(`Installed Codex response schema retained ${keyword} at ${location}.`),
      { code: 'TEST_CODEX_RESPONSE_SCHEMA_UNSUPPORTED', keyword, location },
    );
  }
  if (value.type === 'object' && value.properties) {
    const properties = Object.keys(value.properties).sort();
    const required = [...(value.required || [])].sort();
    if (
      value.additionalProperties !== false
      || properties.length !== required.length
      || properties.some((property, index) => property !== required[index])
    ) {
      throw Object.assign(
        new Error(`Installed Codex object schema is not exact at ${location}.`),
        { code: 'TEST_CODEX_RESPONSE_SCHEMA_UNSUPPORTED', location },
      );
    }
  }
  for (const [key, entry] of Object.entries(value)) {
    assertInstalledCodexResponseSchema(entry, `${location}.${key}`);
  }
  return value;
}

export class FakeCodexAppServerConnection {
  constructor({
    disconnectOnResume = false,
    hangingMethods = [],
    permissionProfiles = [
      { id: ':read-only', allowed: true, description: null },
    ],
    readThreadId = null,
    recoveredTurn = null,
    resumeError = null,
    resumeThreadId = null,
  } = {}) {
    this.requests = [];
    this.notifications = [];
    this.subscribers = new Set();
    this.disconnectSubscribers = new Set();
    this.requestHandler = null;
    this.closed = false;
    this.disconnectOnResume = disconnectOnResume;
    this.interruptedTurnIds = new Set();
    this.hangingMethods = new Set(hangingMethods);
    this.permissionProfiles = permissionProfiles;
    this.recoveredTurn = recoveredTurn;
    this.resumeError = resumeError;
    this.readThreadId = readThreadId;
    this.resumeThreadId = resumeThreadId;
  }

  async request(method, params) {
    this.requests.push({ method, params });
    if (this.hangingMethods.has(method)) return new Promise(() => {});
    if (method === 'initialize') return { userAgent: 'fake' };
    if (method === 'permissionProfile/list') {
      return {
        data: this.permissionProfiles,
        nextCursor: null,
      };
    }
    if (method === 'environment/status') return { status: 'ready' };
    if (method === 'environment/info') {
      return { cwd: 'file:///workspace', shell: { name: 'bash' } };
    }
    if (method === 'thread/start') return { thread: { id: 'thread-genesis' } };
    if (method === 'thread/resume') {
      if (this.resumeError) throw this.resumeError;
      const response = { thread: { id: this.resumeThreadId || params.threadId } };
      if (this.disconnectOnResume) this.disconnect();
      return response;
    }
    if (method === 'thread/read') {
      const turns = this.recoveredTurn === null ? [] : [{ ...this.recoveredTurn }];
      for (const turnId of this.interruptedTurnIds) {
        const existing = turns.find((turn) => turn.id === turnId);
        if (existing) existing.status = 'interrupted';
        else turns.push({ id: turnId, status: 'interrupted', items: [] });
      }
      return {
        thread: {
          id: this.readThreadId || params.threadId,
          turns,
        },
      };
    }
    if (method === 'thread/archive') return {};
    if (method === 'turn/start') {
      assertInstalledCodexResponseSchema(params.outputSchema);
      return { turn: { id: 'turn-genesis', status: 'inProgress', items: [] } };
    }
    if (method === 'turn/steer') return { turnId: params.expectedTurnId };
    if (method === 'turn/interrupt') {
      this.interruptedTurnIds.add(params.turnId);
      return {};
    }
    throw new Error(`Unexpected fake request: ${method}`);
  }

  notify(method, params) {
    this.notifications.push({ method, params });
  }

  subscribe(listener) {
    this.subscribers.add(listener);
    return () => this.subscribers.delete(listener);
  }

  onDisconnect(listener) {
    this.disconnectSubscribers.add(listener);
    return () => this.disconnectSubscribers.delete(listener);
  }

  setRequestHandler(handler) {
    this.requestHandler = handler;
  }

  async close() {
    this.closed = true;
  }

  emit(method, params) {
    for (const listener of this.subscribers) listener({ method, params });
  }

  disconnect() {
    const error = Object.assign(new Error('connection lost'), {
      code: 'CODEX_APP_SERVER_DISCONNECTED',
    });
    for (const listener of this.disconnectSubscribers) listener(error);
  }

  finish(mode, status = 'completed', operations = []) {
    const finalItem = {
      id: 'final',
      type: 'agentMessage',
      phase: 'final_answer',
      text: JSON.stringify({
        report: synchronizerReport(mode, operations.length > 0 ? 'updated' : 'unchanged'),
        operations,
      }),
    };
    this.emit('item/completed', {
      completedAtMs: Date.now(),
      threadId: 'thread-genesis',
      turnId: 'turn-genesis',
      item: finalItem,
    });
    this.emit('turn/completed', {
      threadId: 'thread-genesis',
      turn: { id: 'turn-genesis', status, items: [finalItem] },
    });
  }

  finishResult(value, status = 'completed', { threadId = 'thread-genesis' } = {}) {
    const finalItem = {
      id: 'final',
      type: 'agentMessage',
      phase: 'final_answer',
      text: JSON.stringify(value),
    };
    this.emit('item/completed', {
      completedAtMs: Date.now(),
      threadId,
      turnId: 'turn-genesis',
      item: finalItem,
    });
    this.emit('turn/completed', {
      threadId,
      turn: { id: 'turn-genesis', status, items: [finalItem] },
    });
  }
}
