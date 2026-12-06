import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent_reply.dart';
import 'package:mindmine/modules/agents/domain/models/setting_input.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';
import 'package:mindmine/modules/agents/domain/usecases/build_setting_inputs.dart';
import 'package:mindmine/modules/agents/domain/usecases/parse_setting_inputs.dart';
import 'package:mindmine/modules/agents/infra/mutations/server_mutations.dart';
import 'package:mindmine/modules/agents/view/agent_reply_text.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/profile_fields.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/settings_dialog_frame.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/settings_form.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noName = '';

class CreateAgentForm extends ConsumerStatefulWidget {
  const CreateAgentForm({
    required this.specs,
    required this.defaultPersona,
    super.key,
  });

  final IList<SettingSpec> specs;
  final String defaultPersona;

  @override
  ConsumerState<CreateAgentForm> createState() => _CreateAgentFormState();
}

class _CreateAgentFormState extends ConsumerState<CreateAgentForm> {
  final _nameController = TextEditingController();
  late final _personaController = TextEditingController(
    text: widget.defaultPersona,
  );
  IMap<String, SettingInput>? _editedInputs;
  AgentReply? _refusalReply;
  String _refusedName = _noName;
  String _typedName = _noName;

  late final _defaultInputs = buildSettingInputs(widget.specs, const {});

  IMap<String, SettingInput> get _inputs => _editedInputs ?? _defaultInputs;

  @override
  void initState() {
    super.initState();
    _nameController.addListener(_readTypedName);
  }

  void _readTypedName() {
    final typedName = _nameController.text.trim();
    if (typedName == _typedName) return;
    setState(() => _typedName = typedName);
  }

  @override
  void dispose() {
    _nameController
      ..removeListener(_readTypedName)
      ..dispose();
    _personaController.dispose();
    super.dispose();
  }

  Future<void> _createAgent() async {
    final l10n = context.l10n;
    final view = View.of(context);
    final textDirection = Directionality.of(context);
    final name = _typedName;
    final creation = await runCreateAgent(
      ref,
      settings: parseSettingInputs(widget.specs, _inputs),
      name: name,
      persona: _personaController.text,
    );
    if (!creation.isAccepted) {
      unawaited(
        SemanticsService.sendAnnouncement(
          view,
          creation.refusalText(
            l10n,
            name: name,
            unknownRefusal: l10n.agentCreationRefused,
          ),
          textDirection,
        ),
      );
    }
    if (!mounted) return;
    if (creation.isAccepted) return Navigator.of(context).pop();
    setState(() {
      _refusalReply = creation;
      _refusedName = name;
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final isCreating = ref.watch(createAgentMutation) is MutationPending;
    final refusalReply = _refusalReply;
    final refusal = refusalReply?.refusalText(
      l10n,
      name: _refusedName,
      unknownRefusal: l10n.agentCreationRefused,
    );
    final (otherRefusal, nameRefusal) = switch ((
      refusalReply?.nameRefusal,
      _typedName == _refusedName,
    )) {
      (null, _) => (refusal, null),
      (_, true) => (null, refusal),
      (_, false) => (null, null),
    };

    return SettingsDialogFrame(
      title: l10n.createAgentTitle,
      hint: l10n.createAgentHint,
      actions: [
        OutlinedButton(
          onPressed: () => Navigator.of(context).pop(),
          child: Text(l10n.cancel),
        ),
        FilledButton(
          onPressed: _typedName.isNotEmpty && !isCreating
              ? () => unawaited(_createAgent())
              : null,
          child: Text(l10n.createAgent),
        ),
      ].lock,
      body: Column(
        crossAxisAlignment: .stretch,
        children: [
          Expanded(
            child: SettingsForm(
              profile: ProfileFields(
                nameController: _nameController,
                nameError: nameRefusal,
                personaController: _personaController,
              ),
              specs: widget.specs,
              inputs: _inputs,
              savedInputs: _defaultInputs,
              onInputChanged: (settingKey, input) => setState(
                () => _editedInputs = _inputs.add(settingKey, input),
              ),
            ),
          ),
          if (otherRefusal != null) ...[
            const AppGap.g2(),
            Text(
              otherRefusal,
              style: theme.textStyles.body(color: theme.colors.destructive),
            ),
          ],
        ],
      ),
    );
  }
}
