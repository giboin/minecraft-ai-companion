import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/setting_input.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';
import 'package:mindmine/modules/agents/domain/usecases/build_setting_inputs.dart';
import 'package:mindmine/modules/agents/domain/usecases/parse_setting_inputs.dart';
import 'package:mindmine/modules/agents/infra/mutations/agent_mutations.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/settings_dialog_frame.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/settings_form.dart';

class AgentSettingsForm extends ConsumerStatefulWidget {
  const AgentSettingsForm({
    required this.agentName,
    required this.specs,
    required this.settings,
    super.key,
  });

  final String agentName;
  final IList<SettingSpec> specs;
  final Map<String, dynamic> settings;

  @override
  ConsumerState<AgentSettingsForm> createState() => _AgentSettingsFormState();
}

class _AgentSettingsFormState extends ConsumerState<AgentSettingsForm> {
  IMap<String, SettingInput>? _editedInputs;

  void _apply(IMap<String, SettingInput> inputs) {
    unawaited(
      runApplyAgentSettings(
        ref,
        agentName: widget.agentName,
        savedSettings: widget.settings,
        settings: parseSettingInputs(widget.specs, inputs),
      ),
    );
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final savedInputs = buildSettingInputs(widget.specs, widget.settings);
    final inputs = _editedInputs ?? savedInputs;
    final changedCount = inputs.entries
        .where((input) => savedInputs[input.key] != input.value)
        .length;
    final hasChanges = changedCount > 0;

    return SettingsDialogFrame(
      title: l10n.agentSettingsTitle(widget.agentName),
      hint: l10n.agentSettingsHint,
      footnote: hasChanges ? l10n.settingsChangedCount(changedCount) : null,
      actions: [
        OutlinedButton(
          onPressed: hasChanges
              ? () => setState(() => _editedInputs = null)
              : null,
          child: Text(l10n.discardChanges),
        ),
        FilledButton(
          onPressed: hasChanges ? () => _apply(inputs) : null,
          child: Text(l10n.applyAndRestart),
        ),
      ].lock,
      body: SettingsForm(
        specs: widget.specs,
        inputs: inputs,
        savedInputs: savedInputs,
        onInputChanged: (settingKey, input) =>
            setState(() => _editedInputs = inputs.add(settingKey, input)),
      ),
    );
  }
}
