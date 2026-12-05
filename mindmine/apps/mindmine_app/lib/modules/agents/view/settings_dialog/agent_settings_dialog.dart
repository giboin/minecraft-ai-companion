import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/infra/agents_providers.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/agent_settings_form.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/settings_dialog_placeholder.dart';

class AgentSettingsDialog extends ConsumerWidget {
  const AgentSettingsDialog({required this.agentName, super.key});

  final String agentName;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final specs$ = ref.watch(settingSpecsProvider);
    final settings$ = ref.watch(agentSettingsProvider(agentName));

    return switch ((specs$, settings$)) {
      (AsyncData(value: final specs), AsyncData(value: final settings)) =>
        AgentSettingsForm(
          agentName: agentName,
          specs: specs,
          settings: settings,
        ),
      _ => SettingsDialogPlaceholder(
        title: l10n.agentSettingsTitle(agentName),
        hasError: specs$.hasError || settings$.hasError,
      ),
    };
  }
}
