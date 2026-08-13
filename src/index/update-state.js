const RECEIPT_STATUSES = new Set([
  'absent',
  'blueprint-stale',
  'catalog-mismatch',
  'current',
  'invalid',
  'program-and-blueprint-stale',
  'program-stale',
]);

const BINDING_STATUSES = new Set([
  'current',
  'invalid',
  'modified',
  'outdated',
  'unbound',
  'unproven',
]);

const CONVERSION_STATUSES = new Set([
  'absent',
  'blocked',
  'completed',
  'invalid',
  'planning',
  'planning-failed',
  'ready',
  'running',
  'stale',
]);

const PACKAGE_CURRENTNESS_STATUSES = new Set([
  'current',
  'invalid',
  'migration-required',
  'modified',
  'not-applicable',
  'outdated',
]);

function orderedBindings(bindings) {
  const values = [...bindings]
    .filter(({ programPath, status }) => (
      typeof programPath === 'string'
      && programPath.length > 0
      && BINDING_STATUSES.has(status)
    ))
    .map((binding) => ({ ...binding }));
  const remaining = new Map(values.map((binding) => [
    binding.programPath,
    binding,
  ]));
  const ordered = [];
  while (remaining.size > 0) {
    const ready = [...remaining.values()]
      .filter((binding) => (binding.dependencies || []).every(
        (dependency) => !remaining.has(dependency),
      ))
      .sort((left, right) => left.programPath.localeCompare(right.programPath));
    const selected = ready.length > 0
      ? ready
      : [[...remaining.values()].sort(
        (left, right) => left.programPath.localeCompare(right.programPath),
      )[0]];
    for (const binding of selected) {
      ordered.push(binding);
      remaining.delete(binding.programPath);
    }
  }
  return ordered;
}

function blueprintLayerStatus(blueprint, receipt) {
  if (blueprint.status !== 'valid') return blueprint.status;
  if (receipt.status === 'absent') return 'unaccepted';
  if (['blueprint-stale', 'program-and-blueprint-stale'].includes(receipt.status)) {
    return 'changed';
  }
  if (receipt.status === 'invalid') return 'unverified';
  return receipt.blueprintCurrent === false ? 'changed' : 'current';
}

function programLayerStatus(program, receipt) {
  if (program.status === 'invalid') return 'invalid';
  if (!program.present) return 'missing';
  if (receipt.status === 'absent') return 'unaccepted';
  if (receipt.status === 'blueprint-stale') return 'outdated';
  if (['program-stale', 'program-and-blueprint-stale'].includes(receipt.status)) {
    return 'changed';
  }
  if (receipt.status === 'catalog-mismatch') return 'catalog-mismatch';
  if (receipt.status === 'invalid') return 'unverified';
  return 'current';
}

function authorityCurrent(blueprintStatus, programStatus, receipt) {
  return receipt.status === 'current'
    && blueprintStatus === 'current'
    && programStatus === 'current';
}

function machineLayerStatus({
  authorityIsCurrent,
  bindings,
  machine,
  packageCurrentness,
  substrate,
}) {
  if (!authorityIsCurrent) return 'waiting';
  if (
    machine.status === 'invalid'
    || packageCurrentness.status === 'invalid'
    || substrate.status === 'invalid'
    || bindings.some(({ status }) => status === 'invalid')
  ) return 'invalid';
  if (
    packageCurrentness.status === 'migration-required'
    || substrate.status === 'migration-required'
  ) return 'migration-required';
  if (bindings.some(({ status }) => status === 'unbound')) return 'incomplete';
  if (
    packageCurrentness.status === 'outdated'
    || substrate.status === 'outdated'
    || bindings.some(({ status }) => status === 'outdated')
  ) return 'outdated';
  if (
    packageCurrentness.status === 'modified'
    || substrate.status === 'modified'
    || bindings.some(({ status }) => status === 'modified')
  ) return 'modified';
  if (
    substrate.status === 'unproven'
    || bindings.some(({ status }) => status === 'unproven')
  ) return 'unproven';
  if (machine.status === 'incomplete') return 'incomplete';
  return 'current';
}

function operation(id, argv, reviewRequired = false) {
  return { id, argv, reviewRequired };
}

function step(order, layer, selectedOperation) {
  return {
    order,
    layer,
    operation: selectedOperation,
  };
}

function nextAction(selectedOperation) {
  if (selectedOperation === null) return null;
  return {
    id: 'next',
    argv: ['genesis', 'next'],
    reviewRequired: selectedOperation.reviewRequired,
    operation: selectedOperation,
  };
}

function displayAction(selected) {
  return selected === null ? null : selected.argv.join(' ');
}

function result(outcome, layers, steps, {
  choices = [],
  recovery = null,
  selectedOperation = null,
} = {}) {
  const selected = nextAction(selectedOperation);
  return {
    schemaVersion: 1,
    outcome,
    layers,
    steps,
    nextAction: selected,
    nextCommand: displayAction(selected),
    choices,
    ...(recovery === null ? {} : { recovery }),
  };
}

function blocked(layers, layer, id) {
  return result('blocked', layers, [step(
    1,
    layer,
    { id, argv: null, reviewRequired: false },
  )]);
}

function proposal(layers, {
  installOperation,
  layer,
  proposeOperation,
}) {
  const propose = operation(proposeOperation.id, proposeOperation.argv);
  const install = operation(installOperation.id, installOperation.argv, true);
  return result('command', layers, [
    step(1, layer, propose),
    step(2, layer, install),
  ], { selectedOperation: propose });
}

function normalizedReady(ready) {
  if (ready === null || ready === undefined) return null;
  const status = ready.status || 'ready';
  if (status === 'absent') return null;
  if (status === 'invalid') return { ...ready, kind: 'invalid', status };
  if (!['failed', 'generating', 'ready'].includes(status)) {
    return { ...ready, kind: 'invalid', status: 'invalid' };
  }
  const currency = ready.currency || (status === 'ready' ? 'current' : 'generating');
  if (ready.kind === 'program' && ready.direction === null) {
    return { ...ready, status, currency };
  }
  if (ready.kind === 'machine' && ready.direction === null) {
    return { ...ready, status, currency };
  }
  if (
    ready.kind === 'update'
    && ['blueprint', 'program'].includes(ready.direction)
  ) return { ...ready, status, currency };
  return { ...ready, kind: 'invalid', direction: null, status: 'invalid' };
}

function readyLayer(ready) {
  if (ready.kind === 'update') {
    return ready.direction === 'blueprint' ? 'program' : 'blueprint';
  }
  return ready.kind;
}

function readyProposal(layers, ready) {
  if (ready === null) return null;
  if (ready.kind === 'invalid') {
    return blocked(layers, 'program', 'repair-ready-proposal');
  }
  if (ready.status === 'generating') {
    return blocked(layers, readyLayer(ready), 'proposal-generation-in-progress');
  }
  if (ready.status === 'failed' && ready.kind === 'machine') {
    const abort = operation('abort-machine', ['genesis', 'realize', '--abort'], true);
    const recovery = {
      status: 'failed',
      installable: false,
      inputStatus: ready.currency === 'failed' ? 'current' : 'changed',
      diagnostic: ready.diagnostic || null,
      currencyDiagnostic: ready.currencyDiagnostic || null,
      workspace: ready.workspace,
      workspaceRoot: ready.workspaceRoot || null,
      sessionId: ready.sessionId || null,
    };
    let selected = null;
    if (ready.currency === 'failed') {
      selected = operation('resume-machine', [
        'genesis',
        'realize',
        ...(ready.workspace === 'in-place' ? ['--in-place'] : []),
      ]);
    } else if (ready.currency === 'stale') {
      selected = ready.workspace === 'work'
        ? operation('restart-machine', ['genesis', 'realize'])
        : abort;
    }
    if (selected !== null) {
      return result('command', layers, [step(1, readyLayer(ready), selected)], {
        choices: selected === abort ? [] : [abort],
        recovery,
        selectedOperation: selected,
      });
    }
  }
  if (ready.currency === 'stale') {
    const aborts = {
      machine: operation('abort-machine', ['genesis', 'realize', '--abort'], true),
      program: operation('abort-program', ['genesis', 'program', '--abort'], true),
      update: operation('abort-update', ['genesis', 'update', '--abort'], true),
    };
    const abort = aborts[ready.kind];
    return result('command', layers, [step(1, readyLayer(ready), abort)], {
      selectedOperation: abort,
    });
  }
  if (!['current', 'installing'].includes(ready.currency)) {
    return blocked(layers, readyLayer(ready), 'repair-ready-proposal');
  }
  const installs = {
    machine: operation('install-machine', ['genesis', 'realize', '--write'], true),
    program: operation('install-program', ['genesis', 'program', '--write'], true),
    update: operation('install-update', ['genesis', 'update', '--write'], true),
  };
  const install = installs[ready.kind];
  return result('command', layers, [step(1, readyLayer(ready), install)], {
    selectedOperation: install,
  });
}

function normalizedConversion(conversion) {
  if (conversion === null || conversion === undefined) return { status: 'absent' };
  if (!CONVERSION_STATUSES.has(conversion.status)) {
    return { ...conversion, status: 'invalid' };
  }
  return { ...conversion };
}

function conversionProposal(layers, conversion) {
  if (conversion.status === 'ready') {
    const install = operation(
      'install-conversion',
      ['genesis', 'convert', '--write'],
      true,
    );
    return result('command', layers, [step(1, 'program', install)], {
      selectedOperation: install,
    });
  }
  if (conversion.status === 'stale') {
    const abort = operation(
      'abort-conversion',
      ['genesis', 'convert', '--abort'],
      true,
    );
    return result('command', layers, [step(1, 'program', abort)], {
      selectedOperation: abort,
    });
  }
  if (
    conversion.status === 'planning'
    || conversion.status === 'planning-failed'
  ) {
    const abort = operation(
      'abort-conversion',
      ['genesis', 'convert', '--abort'],
      true,
    );
    return result('command', layers, [step(1, 'program', abort)], {
      selectedOperation: abort,
    });
  }
  if (conversion.status === 'running') {
    const resume = operation(
      'resume-conversion',
      ['genesis', 'convert', '--resume'],
      true,
    );
    return result('command', layers, [step(1, 'program', resume)], {
      selectedOperation: resume,
    });
  }
  if (conversion.status === 'blocked') {
    return blocked(layers, 'program', 'repair-conversion-plan');
  }
  if (conversion.status === 'invalid') {
    return blocked(layers, 'program', 'repair-conversion-state');
  }
  return null;
}

/**
 * Projects already-inspected project facts into one deterministic next workflow.
 * It performs no I/O and grants no write or model authority.
 */
export function buildProjectUpdateState({
  blueprint = { status: 'missing' },
  conversion = { status: 'absent' },
  generated = { status: 'current' },
  machine = { status: 'incomplete' },
  machineBindings = [],
  packageCurrentness = { status: 'not-applicable' },
  program = { present: false, status: 'ok' },
  ready = null,
  receipt = { status: 'absent' },
  stack = { status: 'unknown' },
  substrate = { status: 'unknown' },
} = {}) {
  const receiptState = RECEIPT_STATUSES.has(receipt.status)
    ? receipt
    : { ...receipt, status: 'invalid' };
  const bindings = orderedBindings(machineBindings);
  const packageState = PACKAGE_CURRENTNESS_STATUSES.has(packageCurrentness.status)
    ? packageCurrentness
    : { ...packageCurrentness, status: 'invalid' };
  const conversionState = normalizedConversion(conversion);
  const blueprintStatus = blueprintLayerStatus(blueprint, receiptState);
  const programStatus = programLayerStatus(program, receiptState);
  const currentAuthority = authorityCurrent(
    blueprintStatus,
    programStatus,
    receiptState,
  );
  const machineStatus = machineLayerStatus({
    authorityIsCurrent: currentAuthority,
    bindings,
    machine,
    packageCurrentness: packageState,
    substrate,
  });
  const layers = [
    {
      layer: 'blueprint',
      status: blueprintStatus,
      path: 'genesis/blueprint.md',
    },
    {
      layer: 'program',
      status: programStatus,
      receiptStatus: receiptState.status,
    },
    {
      layer: 'machine',
      status: machineStatus,
      bindings,
      generatedStatus: generated.status,
      packageStatus: packageState.status,
      substrateStatus: substrate.status,
    },
  ];

  const normalizedProposal = normalizedReady(ready);
  const proposalInstalling = normalizedProposal?.currency === 'installing';
  const conversionRunning = conversionState.status === 'running';
  const conversionActive = !['absent', 'completed'].includes(conversionState.status);
  if (normalizedProposal !== null && conversionActive) {
    if (proposalInstalling && !conversionRunning) {
      return readyProposal(layers, normalizedProposal);
    }
    if (conversionRunning && !proposalInstalling) {
      return conversionProposal(layers, conversionState);
    }
    return blocked(layers, 'program', 'repair-proposal-lifecycle-conflict');
  }
  if (proposalInstalling) {
    return readyProposal(layers, normalizedProposal);
  }
  const conversionResult = conversionProposal(layers, conversionState);
  if (conversionResult !== null) return conversionResult;

  if (blueprintStatus === 'invalid' || blueprintStatus === 'empty') {
    return blocked(layers, 'blueprint', 'repair-blueprint');
  }
  if (programStatus === 'invalid') {
    return blocked(layers, 'program', 'repair-program');
  }
  if (['invalid', 'catalog-mismatch'].includes(receiptState.status)) {
    return blocked(layers, 'program', 'repair-program-authority');
  }

  const readyResult = readyProposal(layers, normalizedProposal);
  if (readyResult !== null) return readyResult;

  if (receiptState.status === 'absent') {
    if (program.present) {
      if (['missing', 'not-required', 'selection-required'].includes(stack.status)) {
        const select = operation('select-stack', ['genesis', 'stack', 'list']);
        return result('command', layers, [step(1, 'machine', select)], {
          selectedOperation: select,
        });
      }
      if (stack.status === 'invalid') {
        return blocked(layers, 'machine', 'repair-stack');
      }
      if (conversionState.status === 'completed') {
        return blocked(layers, 'program', 'repair-conversion-state');
      }
      return proposal(layers, {
        installOperation: {
          id: 'install-conversion',
          argv: ['genesis', 'convert', '--write'],
        },
        layer: 'program',
        proposeOperation: {
          id: 'propose-conversion',
          argv: ['genesis', 'convert'],
        },
      });
    }
    if (blueprintStatus === 'missing') {
      const initialize = operation(
        'initialize-blueprint',
        ['genesis', 'blueprint', 'init'],
      );
      return result('command', layers, [step(1, 'blueprint', initialize)], {
        selectedOperation: initialize,
      });
    }
    return proposal(layers, {
      installOperation: {
        id: 'install-program',
        argv: ['genesis', 'program', '--write'],
      },
      layer: 'program',
      proposeOperation: {
        id: 'propose-program',
        argv: ['genesis', 'program'],
      },
    });
  }

  if (receiptState.status === 'blueprint-stale') {
    if (blueprintStatus === 'missing') {
      const initialize = operation(
        'initialize-blueprint',
        ['genesis', 'blueprint', 'init'],
      );
      return result('command', layers, [step(1, 'blueprint', initialize)], {
        selectedOperation: initialize,
      });
    }
    return proposal(layers, {
      installOperation: {
        id: 'install-program',
        argv: ['genesis', 'program', '--write'],
      },
      layer: 'program',
      proposeOperation: {
        id: 'propose-program',
        argv: ['genesis', 'program'],
      },
    });
  }

  if (receiptState.status === 'program-stale') {
    return proposal(layers, {
      installOperation: {
        id: 'install-update',
        argv: ['genesis', 'update', '--write'],
      },
      layer: 'blueprint',
      proposeOperation: {
        id: 'propose-blueprint',
        argv: ['genesis', 'update'],
      },
    });
  }

  if (receiptState.status === 'program-and-blueprint-stale') {
    const choices = ['blueprint', 'program'].map((direction) => ({
      id: `resolve-from-${direction}`,
      direction,
      argv: ['genesis', 'next', '--resolve-from', direction],
      reviewRequired: false,
      operation: operation(
        `propose-update-from-${direction}`,
        ['genesis', 'update', '--resolve-from', direction],
      ),
    }));
    return result('decision', layers, [step(1, 'program', {
      id: 'resolve-blueprint-program-conflict',
      argv: null,
      reviewRequired: true,
    })], { choices });
  }

  if (!currentAuthority) {
    return blocked(layers, 'program', 'repair-program-authority');
  }
  if (machineStatus === 'invalid') {
    if (packageState.status === 'invalid') {
      return blocked(layers, 'machine', 'repair-package-currentness');
    }
    return blocked(layers, 'machine', 'repair-machine');
  }
  if (stack.status === 'invalid') {
    return blocked(layers, 'machine', 'repair-stack');
  }

  const machineNeedsWork = machineStatus !== 'current';
  if (
    machineNeedsWork
    && ['missing', 'selection-required'].includes(stack.status)
  ) {
    const select = operation('select-stack', ['genesis', 'stack', 'list']);
    return result('command', layers, [step(1, 'machine', select)], {
      selectedOperation: select,
    });
  }

  if (generated.status === 'invalid') {
    return blocked(layers, 'machine', 'repair-generated-state');
  }
  if (generated.status === 'stale') {
    const repair = operation(
      'repair-generated-state',
      ['genesis', 'check', '--write'],
    );
    return result('command', layers, [step(1, 'machine', repair)], {
      selectedOperation: repair,
    });
  }

  if (!['current', 'not-applicable'].includes(packageState.status)) {
    return blocked(layers, 'machine', 'repair-package-currentness');
  }

  if (
    substrate.status === 'migration-required'
    || bindings.some(({ status }) => status === 'unbound')
  ) {
    return proposal(layers, {
      installOperation: {
        id: 'install-machine',
        argv: ['genesis', 'realize', '--write'],
      },
      layer: 'machine',
      proposeOperation: {
        id: 'propose-machine',
        argv: ['genesis', 'realize'],
      },
    });
  }

  const synchronization = bindings.filter(({ status }) => (
    ['modified', 'outdated', 'unproven'].includes(status)
  ));
  if (synchronization.length > 0) {
    const steps = synchronization.map(({ programPath }, index) => step(
      index + 1,
      'machine',
      operation('synchronize-machine', ['genesis', 'sync', programPath]),
    ));
    return result('command', layers, steps, {
      selectedOperation: steps[0].operation,
    });
  }

  if (['modified', 'outdated', 'unproven'].includes(substrate.status)) {
    return proposal(layers, {
      installOperation: {
        id: 'install-machine',
        argv: ['genesis', 'realize', '--write'],
      },
      layer: 'machine',
      proposeOperation: {
        id: 'propose-machine',
        argv: ['genesis', 'realize'],
      },
    });
  }

  if (machine.status === 'incomplete') {
    return blocked(layers, 'machine', 'repair-incomplete-machine');
  }
  return result('done', layers, []);
}
