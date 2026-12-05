import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/infra/agents_providers.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/create_agent_form.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/settings_dialog_placeholder.dart';

class CreateAgentDialog extends ConsumerWidget {
  const CreateAgentDialog({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final specs$ = ref.watch(settingSpecsProvider);

    return switch (specs$) {
      AsyncData(value: final specs) => CreateAgentForm(specs: specs),
      AsyncLoading() || AsyncError() => SettingsDialogPlaceholder(
        title: l10n.createAgentTitle,
        hasError: specs$.hasError,
      ),
    };
  }
}
