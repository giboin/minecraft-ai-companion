import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent_settings.dart';
import 'package:mindmine/modules/agents/domain/models/setting_input.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';
import 'package:mindmine/modules/agents/domain/usecases/build_setting_inputs.dart';
import 'package:mindmine/modules/agents/domain/usecases/parse_setting_inputs.dart';
import 'package:mindmine/modules/agents/infra/mutations/agent_mutations.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/profile_fields.dart';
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
  final AgentSettings settings;

  @override
  ConsumerState<AgentSettingsForm> createState() => _AgentSettingsFormState();
}

class _AgentSettingsFormState extends ConsumerState<AgentSettingsForm> {
  late final _personaController = TextEditingController(
    text: widget.settings.persona,
  );
  IMap<String, SettingInput>? _editedInputs;
  bool _isPersonaChanged = false;

  @override
  void initState() {
    super.initState();
    _personaController.addListener(_readPersona);
  }

  void _readPersona() {
    final isPersonaChanged =
        _personaController.text.trim() != widget.settings.persona.trim();
    if (isPersonaChanged == _isPersonaChanged) return;
    setState(() => _isPersonaChanged = isPersonaChanged);
  }

  @override
  void dispose() {
    _personaController
      ..removeListener(_readPersona)
      ..dispose();
    super.dispose();
  }

  void _apply(IMap<String, SettingInput> inputs) {
    unawaited(
      runApplyAgentSettings(
        ref,
        agentName: widget.agentName,
        savedSettings: widget.settings,
        settings: parseSettingInputs(widget.specs, inputs),
        persona: _personaController.text,
      ),
    );
    Navigator.of(context).pop();
  }

  void _discardChanges() {
    _personaController.text = widget.settings.persona;
    setState(() => _editedInputs = null);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final savedInputs = buildSettingInputs(
      widget.specs,
      widget.settings.values,
    );
    final inputs = _editedInputs ?? savedInputs;
    final changedInputCount = inputs.entries
        .where((input) => savedInputs[input.key] != input.value)
        .length;
    final changedCount = changedInputCount + (_isPersonaChanged ? 1 : 0);
    final hasChanges = changedCount > 0;

    return SettingsDialogFrame(
      title: l10n.agentSettingsTitle(widget.agentName),
      hint: l10n.agentSettingsHint,
      footnote: hasChanges ? l10n.settingsChangedCount(changedCount) : null,
      actions: [
        OutlinedButton(
          onPressed: hasChanges ? _discardChanges : null,
          child: Text(l10n.discardChanges),
        ),
        FilledButton(
          onPressed: hasChanges ? () => _apply(inputs) : null,
          child: Text(l10n.applyAndRestart),
        ),
      ].lock,
      body: SettingsForm(
        profile: ProfileFields(
          nameController: null,
          nameError: null,
          personaController: _personaController,
        ),
        specs: widget.specs,
        inputs: inputs,
        savedInputs: savedInputs,
        onInputChanged: (settingKey, input) =>
            setState(() => _editedInputs = inputs.add(settingKey, input)),
      ),
    );
  }
}
