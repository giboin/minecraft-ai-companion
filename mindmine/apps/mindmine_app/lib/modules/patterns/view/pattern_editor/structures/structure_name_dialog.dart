import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/shared/view/settings_dialog_frame.dart';

const _noHint = '';

class StructureNameDialog extends StatefulWidget {
  const StructureNameDialog({
    required this.isFree,
    this.currentName,
    super.key,
  });

  final bool Function(String name) isFree;
  final String? currentName;

  @override
  State<StructureNameDialog> createState() => _NewStructureDialogState();
}

class _NewStructureDialogState extends State<StructureNameDialog> {
  late final _controller = TextEditingController(text: widget.currentName);

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _create() {
    final name = _controller.text.trim();
    if (widget.isFree(name)) Navigator.of(context).pop(name);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;

    return ListenableBuilder(
      listenable: _controller,
      builder: (context, _) {
        final name = _controller.text.trim();
        final isFree = widget.isFree(name);

        final currentName = widget.currentName;

        return SettingsDialogFrame(
          title: currentName == null
              ? l10n.structureNewTitle
              : l10n.structureRenameTitle(currentName),
          hint: currentName == null ? l10n.structureNewHint : _noHint,
          body: TextField(
            controller: _controller,
            autofocus: true,
            decoration: InputDecoration(
              labelText: l10n.structureNewName,
              helperText: l10n.structureNewNameRule,
              errorText: name.isEmpty || isFree
                  ? null
                  : l10n.structureNewNameTaken,
            ),
            onSubmitted: (_) => _create(),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(context).pop(),
              child: Text(l10n.cancel),
            ),
            FilledButton(
              onPressed: isFree ? _create : null,
              child: Text(
                currentName == null
                    ? l10n.structureNewCreate
                    : l10n.structureRename,
              ),
            ),
          ].lock,
        );
      },
    );
  }
}
