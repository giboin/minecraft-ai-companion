import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/view/destructive_button.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ShutdownConfirmDialog extends StatelessWidget {
  const ShutdownConfirmDialog({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;

    return DialogBlur(
      child: AlertDialog(
        title: Text(l10n.fullShutdown),
        content: Text(l10n.shutdownConfirmMessage),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text(l10n.cancel),
          ),
          DestructiveButton(
            label: l10n.fullShutdown,
            onPressed: () => Navigator.of(context).pop(true),
          ),
        ],
      ),
    );
  }
}
