import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/brick_shape.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/infra/adapters/script_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/option_field.dart';
import 'package:mindmine/modules/patterns/view/problems/problem_texts.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _brickWidth = 120.0;
const _noArgument = '';

class ScriptLineRow extends StatefulWidget {
  const ScriptLineRow({
    required this.number,
    required this.line,
    required this.bricks,
    required this.marks,
    required this.problems,
    required this.onChanged,
    required this.onRemoved,
    super.key,
  });

  final int number;
  final String line;
  final IList<BrickShape> bricks;
  final IList<String> marks;
  final IList<PatternProblem> problems;
  final ValueChanged<String> onChanged;
  final VoidCallback onRemoved;

  @override
  State<ScriptLineRow> createState() => _ScriptLineRowState();
}

class _ScriptLineRowState extends State<ScriptLineRow> {
  // ignore: mindmine_lints/avoid_comments, a workaround
  // A copy of the arguments as typed: the line drops the spaces at its end
  // and the empty arguments, so read back it would undo a keystroke.
  late var _arguments = _read();

  BrickShape? get _brick {
    final name = brickOfLine(widget.line);

    return widget.bricks.firstWhereOrNull((shape) => shape.name == name);
  }

  IList<String> _read() => switch (_brick) {
    final brick? => lineArguments(widget.line, brick),
    null => const IList.empty(),
  };

  @override
  void didUpdateWidget(ScriptLineRow oldWidget) {
    super.didUpdateWidget(oldWidget);
    final brick = _brick;
    if (brick == null || widget.line != lineOf(brick.name, _arguments)) {
      _arguments = _read();
    }
  }

  void _changed(BrickShape brick, int at, String value) {
    final arguments = List.generate(
      brick.arguments.length,
      (index) =>
          index == at ? value : (_arguments.getOrNull(index) ?? _noArgument),
    ).lock;
    setState(() => _arguments = arguments);
    widget.onChanged(lineOf(brick.name, arguments));
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final number = widget.number;
    final brick = _brick;
    final shown = brick == null ? 0 : shownArgumentCount(brick, _arguments);

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s1,
      children: [
        Row(
          crossAxisAlignment: .start,
          spacing: theme.spacing.s2,
          children: [
            SizedBox(
              width: MediaQuery.textScalerOf(context).scale(_brickWidth),
              child: DropdownButtonFormField<String>(
                isExpanded: true,
                initialValue: brick?.name,
                decoration: InputDecoration(
                  labelText: l10n.scriptBrick(number),
                ),
                items: [
                  for (final shape in widget.bricks)
                    DropdownMenuItem(
                      value: shape.name,
                      child: Text(shape.name, style: theme.textStyles.data()),
                    ),
                ],
                onChanged: (picked) =>
                    picked == null ? null : widget.onChanged(picked),
              ),
            ),
            if (brick != null)
              for (final (at, argument) in brick.arguments.take(shown).indexed)
                Expanded(
                  child: _ArgumentField(
                    argument: argument,
                    value: _arguments.getOrNull(at) ?? _noArgument,
                    marks: widget.marks,
                    onChanged: (value) => _changed(brick, at, value),
                  ),
                ),
            IconButton(
              tooltip: l10n.scriptRemoveLine(number),
              onPressed: widget.onRemoved,
              icon: const Icon(Icons.close),
            ),
          ],
        ),
        for (final problem in widget.problems)
          Text(
            problem.text(l10n),
            style: theme.textStyles.hint(color: theme.colors.destructive),
          ),
      ],
    );
  }
}

class _ArgumentField extends StatelessWidget {
  const _ArgumentField({
    required this.argument,
    required this.value,
    required this.marks,
    required this.onChanged,
  });

  final BrickArgumentShape argument;
  final String value;
  final IList<String> marks;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) => switch (argument.kind) {
    .place when marks.isNotEmpty && (value.isEmpty || isMarkReference(value)) =>
      OptionField(
        label: argument.name,
        value: value,
        options: marks,
        onChanged: onChanged,
      ),
    .place || .name || .number || .text || .word => DocumentTextField(
      value: value,
      label: argument.name,
      onChanged: onChanged,
    ),
  };
}
