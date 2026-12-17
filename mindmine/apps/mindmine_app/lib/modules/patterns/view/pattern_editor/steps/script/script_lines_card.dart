import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/infra/schema_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/step_card.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/script/script_line_row.dart';

const _lineSeparator = '\n';
const _textLines = 8;

class ScriptLinesCard extends ConsumerStatefulWidget {
  const ScriptLinesCard({
    required this.index,
    required this.lines,
    required this.marks,
    required this.problems,
    required this.onChanged,
    super.key,
  });

  final int index;
  final IList<String> lines;
  final IList<String> marks;
  final IList<PatternProblem> problems;
  final ValueChanged<IList<String>> onChanged;

  @override
  ConsumerState<ScriptLinesCard> createState() => _ScriptLinesCardState();
}

class _ScriptLinesCardState extends ConsumerState<ScriptLinesCard> {
  var _isText = false;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final bricks = ref.watch(brickShapesProvider).value ?? const IList.empty();
    final lines = widget.lines;
    final firstBrick = bricks.firstOrNull;

    return StepCard(
      title: l10n.scriptLinesTitle,
      trailing: Semantics(
        container: true,
        label: l10n.scriptShowAs,
        child: SegmentedButton<bool>(
          showSelectedIcon: false,
          segments: [
            ButtonSegment(value: false, label: Text(l10n.stepFieldsTitle)),
            ButtonSegment(value: true, label: Text(l10n.scriptLinesText)),
          ],
          selected: {_isText},
          onSelectionChanged: (selection) =>
              setState(() => _isText = selection.firstOrNull ?? false),
        ),
      ),
      children: [
        if (_isText)
          DocumentTextField(
            value: lines.join(_lineSeparator),
            label: l10n.scriptLinesTitle,
            maxLines: _textLines,
            onChanged: (text) =>
                widget.onChanged(text.split(_lineSeparator).toIList()),
          )
        else ...[
          for (final (index, line) in lines.indexed)
            ScriptLineRow(
              number: index + 1,
              line: line,
              bricks: bricks,
              marks: widget.marks,
              problems: problemsUnder(
                widget.problems,
                scriptLinePath(widget.index, index),
              ),
              onChanged: (changed) =>
                  widget.onChanged(lines.replace(index, changed)),
              onRemoved: () => widget.onChanged(lines.removeAt(index)),
            ),
          Align(
            alignment: .centerLeft,
            child: TextButton.icon(
              onPressed: firstBrick == null
                  ? null
                  : () => widget.onChanged(lines.add(firstBrick.name)),
              icon: const Icon(Icons.add),
              label: Text(l10n.scriptAddLine),
            ),
          ),
        ],
      ].lock,
    );
  }
}
