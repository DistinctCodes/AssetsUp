const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const sourceRoot = path.join(root, 'src');
const testRoot = path.join(root, 'test');
const allowlistPath = path.join(root, 'spec-only-imports.allowlist.json');
const configPath = path.join(root, 'tsconfig.json');
const configFile = ts.readConfigFile(configPath, ts.sys.readFile);

if (configFile.error) {
  throw new Error(
    ts.flattenDiagnosticMessageText(configFile.error.messageText, '\n'),
  );
}

const compilerOptions = ts.parseJsonConfigFileContent(
  configFile.config,
  ts.sys,
  root,
).options;

function listTypeScriptFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return listTypeScriptFiles(fullPath);
    return entry.isFile() && /\.tsx?$/.test(entry.name) ? [fullPath] : [];
  });
}

function moduleSpecifiers(sourceFile) {
  const specifiers = [];
  function visit(node) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isImportTypeNode(node)) {
      const argument = node.argument;
      if (ts.isLiteralTypeNode(argument) && ts.isStringLiteralLike(argument.literal)) {
        specifiers.push(argument.literal.text);
      }
    } else if (
      ts.isCallExpression(node) &&
      node.arguments.length > 0 &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      specifiers.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return specifiers;
}

const sourceFiles = listTypeScriptFiles(sourceRoot);
const importers = new Map(
  sourceFiles.map((file) => [path.resolve(file), { production: [], tests: [] }]),
);

for (const importer of [...sourceFiles, ...listTypeScriptFiles(testRoot)]) {
  const source = ts.createSourceFile(
    importer,
    fs.readFileSync(importer, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const isTest = /\.(spec|test)\.tsx?$/.test(importer);
  for (const specifier of moduleSpecifiers(source)) {
    const resolved = ts.resolveModuleName(
      specifier,
      importer,
      compilerOptions,
      ts.sys,
    ).resolvedModule?.resolvedFileName;
    if (!resolved) continue;
    const target = importers.get(path.resolve(resolved));
    if (target) target[isTest ? 'tests' : 'production'].push(importer);
  }
}

const allowlist = JSON.parse(fs.readFileSync(allowlistPath, 'utf8'));
const offenders = [...importers.entries()]
  .filter(
    ([file, sources]) =>
      !file.endsWith('.d.ts') &&
      sources.production.length === 0 &&
      sources.tests.length > 0 &&
      !Object.hasOwn(allowlist, path.relative(root, file).split(path.sep).join('/')),
  )
  .map(([file, sources]) => ({
    file: path.relative(root, file).split(path.sep).join('/'),
    specs: sources.tests.map((source) =>
      path.relative(root, source).split(path.sep).join('/'),
    ),
  }));

if (offenders.length > 0) {
  console.error('Backend source files imported only by tests:');
  for (const offender of offenders) {
    console.error(`- ${offender.file} (spec: ${offender.specs.join(', ')})`);
  }
  process.exitCode = 1;
} else {
  console.log('No backend source files are imported only by tests.');
}
