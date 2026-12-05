import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/settings_dialog_frame.dart';

const _noHint = '';

class SettingsDialogPlaceholder extends StatelessWidget {
  const SettingsDialogPlaceholder({
    required this.title,
    required this.hasError,
    super.key,
  });

  final String title;
  final bool hasError;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;

    return SettingsDialogFrame(
      title: title,
      hint: _noHint,
      actions: const IList.empty(),
      body: Center(
        child: hasError
            ? Text(l10n.settingsLoadError)
            : const CircularProgressIndicator(),
      ),
    );
  }
}
