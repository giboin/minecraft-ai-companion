import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/view/import_dialog/import_schematic_dialog.dart';
import 'package:mindmine/shared/view/route_opener.dart';

class ImportSchematicButton extends StatelessWidget {
  const ImportSchematicButton({
    required this.agentName,
    required this.agentNames,
    required this.entries,
    super.key,
  });

  final String? agentName;
  final IList<String> agentNames;
  final IList<PatternEntry> entries;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final agentName = this.agentName;

    return RouteOpener(
      openRoute: (context) => showDialog<void>(
        context: context,
        builder: (_) => ImportSchematicDialog(
          agentName: agentName,
          agentNames: agentNames,
          entries: entries,
        ),
      ),
      builder: (_, open) => FilledButton(
        onPressed: open,
        child: Text(
          agentName == null
              ? l10n.patternsImport
              : l10n.patternsImportFor(agentName),
        ),
      ),
    );
  }
}
