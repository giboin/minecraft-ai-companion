import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_change.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/models/schematic_import.dart';
import 'package:mindmine/modules/patterns/infra/mutations/pattern_mutations.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/import_dialog/import_schematic_form.dart';
import 'package:mindmine/modules/patterns/view/import_dialog/schematic_import_summary.dart';
import 'package:mindmine/shared/view/settings_dialog_frame.dart';

class ImportSchematicDialog extends ConsumerStatefulWidget {
  const ImportSchematicDialog({
    required this.agentName,
    required this.agentNames,
    required this.entries,
    super.key,
  });

  final String? agentName;
  final IList<String> agentNames;
  final IList<PatternEntry> entries;

  @override
  ConsumerState<ImportSchematicDialog> createState() =>
      _ImportSchematicDialogState();
}

class _ImportSchematicDialogState extends ConsumerState<ImportSchematicDialog> {
  final _nameController = TextEditingController();
  final _docController = TextEditingController();
  late String? _agentName = widget.agentName;
  SchematicFile? _file;
  SchematicImport? _done;
  PatternChangeRefused? _refusal;

  @override
  void dispose() {
    _nameController.dispose();
    _docController.dispose();
    super.dispose();
  }

  Future<void> _pickFile() async {
    final file = await ref.read(schematicFilePickerProvider)();
    if (file == null || !mounted) return;
    setState(() => _file = file);
    if (_nameController.text.isEmpty) {
      _nameController.text = patternNameOf(file.fileName);
    }
  }

  Future<void> _import() async {
    final file = _file;
    if (file == null) return;
    final answer = await runImportSchematic(
      ref,
      file: file,
      name: _nameController.text.trim(),
      doc: _docController.text.trim(),
      agentName: _agentName,
    );
    if (!mounted) return;
    setState(() {
      _done = answer.done;
      _refusal = answer.refusal;
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final done = _done;
    final isImporting = ref.watch(importSchematicMutation) is MutationPending;

    return SettingsDialogFrame(
      title: l10n.importTitle,
      hint: l10n.importHint,
      actions: done != null
          ? [
              FilledButton(
                onPressed: () => Navigator.of(context).pop(),
                child: Text(l10n.close),
              ),
            ].lock
          : [
              OutlinedButton(
                onPressed: () => Navigator.of(context).pop(),
                child: Text(l10n.cancel),
              ),
              ListenableBuilder(
                listenable: _nameController,
                builder: (_, _) => FilledButton(
                  onPressed:
                      _file != null &&
                          _nameController.text.trim().isNotEmpty &&
                          !isImporting
                      ? () => unawaited(_import())
                      : null,
                  child: Text(l10n.importConfirm),
                ),
              ),
            ].lock,
      body: done != null
          ? SchematicImportSummary(result: done)
          : ImportSchematicForm(
              file: _file,
              nameController: _nameController,
              docController: _docController,
              agentName: _agentName,
              agentNames: widget.agentNames,
              entries: widget.entries,
              refusal: _refusal,
              onPickFile: () => unawaited(_pickFile()),
              onScopeChanged: (agentName) =>
                  setState(() => _agentName = agentName),
            ),
    );
  }
}

String patternNameOf(String fileName) {
  final stem = (fileName.split('.').firstOrNull ?? fileName).toLowerCase();

  return stem.replaceAll(RegExp('[^a-z0-9_]+'), '_');
}
