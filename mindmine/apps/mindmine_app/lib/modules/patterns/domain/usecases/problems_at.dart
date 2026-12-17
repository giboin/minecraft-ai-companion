import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';

const _separator = '/';
const _lineBreak = '\n';

bool isUnder(PatternProblem problem, String path) =>
    problem.path == path || problem.path.startsWith('$path$_separator');

IList<PatternProblem> problemsUnder(
  IList<PatternProblem> problems,
  String path,
) => problems.where((problem) => isUnder(problem, path)).toIList();

String? problemText(IList<PatternProblem> problems, String path) =>
    _joined(problemsUnder(problems, path));

String? exactProblemText(IList<PatternProblem> problems, String path) =>
    _joined(problems.where((problem) => problem.path == path).toIList());

String? _joined(IList<PatternProblem> problems) => problems.isEmpty
    ? null
    : problems.map((problem) => problem.message).join(_lineBreak);

const _params = 'params';
const _structures = 'structures';
const _boxes = 'boxes';
const _base = 'base';
const _args = 'args';
const _steps = 'steps';
const _scriptLines = 'do';
const _exampleArgs = 'exampleArgs';

String _pathOf(Iterable<Object> parts) =>
    '$_separator${parts.join(_separator)}';

String parameterPath(String name, [String? key]) =>
    _pathOf([_params, name, ?key]);

String structurePath(String name) => _pathOf([_structures, name]);

String boxesPath(String structure) => _pathOf([_structures, structure, _boxes]);

String basePath(String structure) => _pathOf([_structures, structure, _base]);

String argPath(String name) => _pathOf([_args, name]);

final argsPath = _pathOf([_args]);

final exampleArgsPath = _pathOf([_exampleArgs]);

String stepPath(int index) => _pathOf([_steps, index]);

String scriptLinePath(int step, int line) =>
    _pathOf([_steps, step, _scriptLines, line]);

String below(String path, Object part) => '$path$_separator$part';

// ignore: mindmine_lints/avoid_comments, a workaround
// The box a problem is about, read from its path
// ("/structures/house/boxes/3/block"): null for the rest.
int? problemBox(PatternProblem problem) =>
    switch (problem.path.split(_separator)) {
      [_, _structures, _, _boxes, final index, ...] => int.tryParse(index),
      _ => null,
    };
