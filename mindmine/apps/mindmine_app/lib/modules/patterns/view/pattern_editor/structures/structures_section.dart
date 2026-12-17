import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/structures/structure_actions_button.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/structures/structure_name_dialog.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/structures/structure_preview.dart';
import 'package:mindmine/modules/patterns/view/pattern_pages/structure_heroes.dart';
import 'package:mindmine/shared/view/route_opener.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class StructuresSection extends StatelessWidget {
  const StructuresSection({
    required this.document,
    required this.agentName,
    required this.problems,
    required this.isFree,
    required this.onOpened,
    required this.onCreated,
    required this.onChanged,
    super.key,
  });

  final PatternDocument document;
  final String? agentName;
  final IList<PatternProblem> problems;
  final bool Function(String name) isFree;
  final ValueChanged<String> onOpened;
  final ValueChanged<String> onCreated;
  final ValueChanged<PatternDocument> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final names = structureNames(document);

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s2,
      children: [
        Text(l10n.structuresTitle, style: theme.textStyles.subtitle()),
        Text(l10n.structuresHint, style: theme.textStyles.hint()),
        for (final name in names)
          Stack(
            children: [
              Positioned.fill(child: StructureBackground(name: name)),
              Padding(
                padding: theme.edgeInsets.p3.copyWith(
                  right: kMinInteractiveDimension + theme.spacing.s2,
                ),
                child: StructurePreview(
                  name: name,
                  documentText: documentText(document),
                  zones: boxesOf(structureOf(document, name)).length,
                  agentName: agentName,
                  problems: problems,
                  onOpened: () => onOpened(name),
                ),
              ),
              Positioned(
                top: theme.spacing.s2,
                right: theme.spacing.s2,
                child: StructureActionsButton(
                  name: name,
                  isFree: isFree,
                  onRenamed: (renamed) =>
                      onChanged(withStructureRenamed(document, name, renamed)),
                  onDeleted: () => onChanged(withoutStructure(document, name)),
                ),
              ),
            ],
          ),
        Align(
          alignment: .centerLeft,
          child: RouteOpener(
            openRoute: (context) async {
              final name = await showDialog<String>(
                context: context,
                builder: (_) => StructureNameDialog(isFree: isFree),
              );
              if (name != null) onCreated(name);
            },
            builder: (_, open) => TextButton.icon(
              onPressed: open,
              icon: const Icon(Icons.add),
              label: Text(l10n.structureNew),
            ),
          ),
        ),
      ],
    );
  }
}
