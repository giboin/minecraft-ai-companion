import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent_creation.dart';
import 'package:mindmine/modules/agents/domain/models/profile_pick.dart';
import 'package:mindmine/modules/agents/domain/models/setting_input.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';
import 'package:mindmine/modules/agents/domain/usecases/build_setting_inputs.dart';
import 'package:mindmine/modules/agents/domain/usecases/parse_setting_inputs.dart';
import 'package:mindmine/modules/agents/infra/mutations/pick_profile.dart';
import 'package:mindmine/modules/agents/infra/mutations/server_mutations.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/settings_dialog_frame.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/settings_form.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class CreateAgentForm extends ConsumerStatefulWidget {
  const CreateAgentForm({required this.specs, super.key});

  final IList<SettingSpec> specs;

  @override
  ConsumerState<CreateAgentForm> createState() => _CreateAgentFormState();
}

class _CreateAgentFormState extends ConsumerState<CreateAgentForm> {
  IMap<String, SettingInput>? _editedInputs;
  ProfilePick? _profilePick;

  IMap<String, SettingInput> get _inputs =>
      _editedInputs ?? buildSettingInputs(widget.specs, const {});

  Future<void> _pickProfile() async {
    final profilePick = await runPickProfile(ref);
    if (profilePick == null || !mounted) return;
    setState(() => _profilePick = profilePick);
  }

  Future<void> _createAgent(PickedProfile profile) async {
    final creation = await runCreateAgent(
      ref,
      settings: parseSettingInputs(widget.specs, _inputs),
      profile: profile,
    );
    if (creation.isCreated && mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final profilePick = _profilePick;
    final creation = ref.watch(createAgentMutation);
    final (profile, profileStatus) = switch (profilePick) {
      PickedProfile(:final name) => (
        profilePick,
        l10n.profilePicked(name ?? l10n.profileWithoutName),
      ),
      InvalidProfile() || null => (null, l10n.profileNotPicked),
    };
    final (isCreating, error) = switch ((profilePick, creation)) {
      (InvalidProfile(), _) => (false, l10n.profileInvalid),
      (_, MutationPending()) => (true, null),
      (
        _,
        MutationSuccess(
          value: AgentCreation(isCreated: false, :final refusalReason),
        ),
      ) =>
        (false, refusalReason ?? l10n.agentCreationRefused),
      (_, MutationIdle() || MutationSuccess() || MutationError()) => (
        false,
        null,
      ),
    };

    return SettingsDialogFrame(
      title: l10n.createAgentTitle,
      hint: l10n.createAgentHint,
      actions: [
        OutlinedButton(
          onPressed: () => unawaited(_pickProfile()),
          child: Text(l10n.pickProfile),
        ),
        FilledButton(
          onPressed: profile == null || isCreating
              ? null
              : () => unawaited(_createAgent(profile)),
          child: Text(l10n.createAgent),
        ),
      ].lock,
      body: Column(
        crossAxisAlignment: .stretch,
        children: [
          Text(profileStatus, style: theme.textStyles.bodyStrong()),
          const AppGap.g3(),
          Expanded(
            child: SettingsForm(
              specs: widget.specs,
              inputs: _inputs,
              onInputChanged: (settingKey, input) => setState(
                () => _editedInputs = _inputs.add(settingKey, input),
              ),
            ),
          ),
          if (error != null) ...[
            const AppGap.g2(),
            Text(
              error,
              style: theme.textStyles.body(color: theme.colors.destructive),
            ),
          ],
        ],
      ),
    );
  }
}
