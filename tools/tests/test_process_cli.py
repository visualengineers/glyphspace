"""
Tests for the local CSV import: tools/process.py and tools/dataset_common.py.

Run from the repository root (-B and no cache provider leave no cache files behind):
    python -B -m pytest -p no:cacheprovider tools/tests/test_process_cli.py

Every test runs twice: with the installed pandas defaults and with pandas 3
behaviour switched on (Copy-on-Write and the `str` dtype for text columns).
"""
import importlib.util
import json
import re
import sys
from pathlib import Path
from types import ModuleType, SimpleNamespace

import numpy as np
import pandas as pd
import pytest

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
sys.dont_write_bytecode = True

import dataset_common as dc  # noqa: E402

pytestmark = pytest.mark.filterwarnings('error::FutureWarning')

# Text columns with at most this many values are one-hot encoded (the CLI uses 1).
ONE_HOT_THRESHOLD = 10


# pandas 3 always has these behaviours; with pandas 2 the second run turns them on.
PANDAS_3 = int(pd.__version__.split('.')[0]) >= 3


@pytest.fixture(autouse=True, params=['pandas-default', 'pandas-3-mode'])
def pandas_mode(request, tmp_path, monkeypatch):
    # The import writes its files relative to the working directory.
    monkeypatch.chdir(tmp_path)
    if request.param == 'pandas-default':
        yield
        return
    if PANDAS_3:
        pytest.skip('pandas 3 is installed, so the default run already covers it')
    with pd.option_context('mode.copy_on_write', True, 'future.infer_string', True):
        yield


def with_id(columns: dict) -> pd.DataFrame:
    rows = len(next(iter(columns.values())))
    return pd.DataFrame({'ID': [str(i) for i in range(rows)], **columns})


def import_frame(frame: pd.DataFrame, threshold: int = ONE_HOT_THRESHOLD) -> dict:
    """Schema, feature rows and meta that dataset_common writes for `frame`."""
    columns = dc.plan_features(frame, threshold)
    dc.generate_schema(columns, 'out', glyph_limit=5)
    features_df = dc.generate_features(frame, columns, 'out')
    dc.generate_meta(features_df, columns, frame, 'out', histogram_bins=20)
    return {kind: json.loads(Path(f'out.{kind}.json').read_text(encoding='utf-8'))
            for kind in ('schema', 'feature', 'meta')}


def feature_column(result: dict, key: str) -> list[float]:
    return [row['features']['1'][key] for row in result['feature']]


def tooltip_column(result: dict, key: str) -> list[str]:
    return [row['values'][key] for row in result['feature']]


# --- Missing numbers and dates ------------------------------------------------------


def test_missing_numbers_do_not_squeeze_the_real_values():
    result = import_frame(with_id({'price': [100.0, np.nan, 150.0, 200.0]}))

    assert feature_column(result, '1') == [0.0, 0.0, 0.5, 1.0]
    assert tooltip_column(result, '1') == ['100.0', '', '150.0', '200.0']


def test_missing_dates_do_not_squeeze_the_real_dates():
    frame = with_id({'sold_date': ['2024-01-01', None, '2024-01-11', '2024-01-21']})  # 10 days apart

    result = import_frame(frame)

    assert feature_column(result, '1') == [0.0, 0.0, 0.5, 1.0]
    assert tooltip_column(result, '1') == ['2024-01-01', '', '2024-01-11', '2024-01-21']


def test_the_meta_statistics_use_the_placed_missing_values():
    result = import_frame(with_id({'price': [100.0, np.nan, 150.0, 200.0]}))

    meta = result['meta']['features']['1']
    assert (meta['min'], meta['max'], meta['median']) == (0.0, 1.0, 0.25)


def test_a_column_without_any_value_becomes_0_without_warnings(recwarn):
    result = import_frame(with_id({'empty': [np.nan] * 3, 'x': [1.0, 2.0, 3.0]}))

    assert feature_column(result, '1') == [0.0, 0.0, 0.0]
    assert [str(w.message) for w in recwarn] == []


def test_a_constant_column_is_counted_in_the_first_histogram_bin():
    # A constant column has one value, so the CLI treats it as categorical: one bin, bin 0.
    # x has more distinct values than ENUMERATE_THRESHOLD, so it is numeric with 20 bins.
    result = import_frame(with_id({'c': [5.0] * 25, 'x': [float(i) for i in range(25)]}))

    histogram = result['meta']['features']['1']['histogram']
    assert [key for key, density in histogram.items() if density > 0] == ['0']
    assert result['meta']['features']['2']['histogram']['19'] > 0  # x at the top of its range


def test_the_numeric_bins_put_a_constant_range_in_the_first_bin():
    # np.histogram would centre the empty range on the value and count it in bin 10.
    histogram = dc._column_meta(pd.Series([0.0, 0.0, 0.0]), 20)['histogram']

    assert [key for key, density in histogram.items() if density > 0] == ['0']


def test_values_without_missing_ones_are_min_max_normalized_as_before():
    result = import_frame(with_id({'n': [2, 4, 6, 10], 'tag': ['b', 'a', 'c', 'a']}), threshold=1)

    assert feature_column(result, '1') == [0.0, 0.25, 0.5, 1.0]
    assert feature_column(result, '2') == [0.5, 0.0, 1.0, 0.0]  # label codes a=0, b=1, c=2


# --- One-hot columns ------------------------------------------------------------


def test_one_hot_tooltip_values_of_categories_with_underscores():
    frame = with_id({'shade': ['blue_ish', 'red', None, 'blue_ish'], 'my_col': ['a_b', 'c', 'a_b', 'c']})

    result = import_frame(frame)

    labels = result['schema']['label']
    assert list(labels.values()) == ['shade_0', 'shade_blue_ish', 'shade_red', 'my_col_a_b', 'my_col_c']
    assert [row['values'] for row in result['feature']] == [
        {'1': '0', '2': '1', '3': '0', '4': '1', '5': '0'},
        {'1': '0', '2': '0', '3': '1', '4': '0', '5': '1'},
        {'1': '', '2': '', '3': '', '4': '1', '5': '0'},  # shade missing: shown as missing
        {'1': '0', '2': '1', '3': '0', '4': '0', '5': '1'},
    ]
    assert feature_column(result, '2') == [1.0, 0.0, 0.0, 1.0]


def test_schema_labels_and_types_follow_the_one_hot_columns():
    rows = 25  # numeric columns with more than 20 distinct values are typed 'numeric'
    frame = with_id({
        'n': [float(i) for i in range(rows)],
        'c': ['green', 'red_x'] * 12 + ['green'],
        'z': [float(rows - 1 - i) for i in range(rows)],
        'sold_date': [f'2024-01-{d:02d}' for d in range(1, rows + 1)],
    })

    result = import_frame(frame)

    schema = result['schema']
    assert schema['label'] == {'1': 'n', '2': 'c_green', '3': 'c_red_x', '4': 'z', '5': 'sold_date'}
    # dates are typed from the imported text, before they become timestamps (as before)
    assert schema['types'] == {'1': 'numeric', '2': 'categorical', '3': 'categorical', '4': 'numeric',
                               '5': 'categorical'}
    assert schema['tooltip'] == ['1', '2', '3', '4', '5']
    assert schema['glyph'] == ['1', '2', '3', '4', '5']
    # every row and the meta have one entry per label, and label 4 really is z
    for row in result['feature']:
        assert list(row['features']['1']) == list(row['values']) == list(schema['label'])
    assert list(result['meta']['features']) == list(schema['label'])
    assert tooltip_column(result, '4')[:2] == ['24.0', '23.0']
    assert feature_column(result, '4')[:2] == [1.0, 23 / 24]


def test_one_hot_columns_have_no_meta_categories():
    frame = with_id({'c': ['x_1', 'y', 'y'], 'tag': ['p', 'q', 'r']})

    result = import_frame(frame, threshold=2)

    meta = result['meta']['features']
    assert [meta[key]['categories'] for key in ('1', '2', '3')] == [[], [], ['p', 'q', 'r']]


def test_label_encoded_categories_match_the_codes_when_values_are_missing():
    # Codes come from LabelEncoder on the filled text (missing -> MISSING_TEXT_CATEGORY),
    # so the category list must include that filler at its sorted position.
    frame = with_id({'tag': ['b', None, 'a', 'c', 'a']})

    result = import_frame(frame, threshold=1)

    assert result['meta']['features']['1']['categories'] == ['missing', 'a', 'b', 'c']


def test_label_encoded_categories_keep_a_real_zero_category():
    frame = with_id({'tag': ['b', '0', 'a', 'c']})

    result = import_frame(frame, threshold=1)

    assert result['meta']['features']['1']['categories'] == ['0', 'a', 'b', 'c']


def test_a_one_hot_column_named_like_another_column_is_rejected():
    frame = with_id({'c': ['x', 'x'], 'c_x': [1.0, 2.0]})  # c one-hot encoded as c_x

    with pytest.raises(ValueError, match='feature columns the name c_x;'):
        dc.plan_features(frame, cardinality_threshold=1)


def test_a_missing_original_value_is_empty_in_the_tooltip_values():
    frame = with_id({
        'n': [0.0, np.nan, 5.0],
        'created_date': ['2024-01-01', None, '2024-03-01'],
        'c': ['a', None, 'b'],  # one-hot encoded: c_0 (the fill for missing), c_a, c_b
    })

    result = import_frame(frame)

    assert [row['values'] for row in result['feature']] == [
        {'1': '0.0', '2': '2024-01-01', '3': '0', '4': '1', '5': '0'},
        {'1': '', '2': '', '3': '', '4': '', '5': ''},
        {'1': '5.0', '2': '2024-03-01', '3': '0', '4': '0', '5': '1'},
    ]


# --- Histograms of categorical features --------------------------------------------


def test_a_label_encoded_feature_gets_one_histogram_bin_per_category():
    # Missing text is a category of its own ("missing"), so it has a bin too.
    frame = with_id({'tag': ['b', None, 'a', 'c', 'a']})

    meta = import_frame(frame, threshold=1)['meta']['features']['1']

    assert meta['categories'] == ['missing', 'a', 'b', 'c']
    assert meta['histogram'] == pytest.approx({'0': 0.2, '1': 0.4, '2': 0.2, '3': 0.2})


def test_a_numeric_categorical_feature_gets_one_bin_per_value_without_the_missing_ones():
    # Like the wizard's pipeline: shares of the items with a value, one bin per category.
    frame = with_id({'quality': [3, 5, 5, None, 8]})

    meta = import_frame(frame)['meta']['features']['1']

    assert meta['categories'] == ['3.0', '5.0', '8.0']
    assert meta['histogram'] == pytest.approx({'0': 0.25, '1': 0.5, '2': 0.25})


def test_the_category_histogram_matches_the_wizards():
    assert dc.category_histogram(np.array([0, 2, 2, 1]), 4) == {'0': 0.25, '1': 0.25, '2': 0.5, '3': 0.0}
    assert dc.category_histogram(np.array([], dtype=int), 2) == {'0': 0.0, '1': 0.0}


BUNDLED_DATA = TOOLS.parent / 'src' / 'assets' / 'data'


def bundled_category_code(value: str, categories: list[str]) -> int | None:
    """Code of an item's original value; a missing number has none, missing text its own category."""
    if value != dc.MISSING_VALUE_TEXT:
        return categories.index(value)
    if all(re.fullmatch(r'-?[\d.]+(e[-+]?\d+)?', category) for category in categories):
        return None
    return categories.index('missing' if 'missing' in categories else dc.MISSING_TEXT_CATEGORY)


@pytest.mark.parametrize('meta_path', sorted(BUNDLED_DATA.glob('*.meta.json')), ids=lambda p: p.name)
def test_the_bundled_datasets_have_one_histogram_bin_per_category(meta_path):
    meta = json.loads(meta_path.read_text(encoding='utf-8'))['features']
    items = json.loads(meta_path.with_name(meta_path.name.replace('.meta.', '.feature.')).read_text(encoding='utf-8'))

    for key, entry in meta.items():
        categories = entry['categories']
        if not categories:
            continue
        codes = [bundled_category_code(item['values'][key], categories) for item in items]
        codes = np.array([code for code in codes if code is not None], dtype=int)
        assert entry['histogram'] == pytest.approx(dc.category_histogram(codes, len(categories))), key


# --- The CLI --------------------------------------------------------------------


class FakeUMAP:
    """Stand-in for umap.UMAP: the first two feature columns."""

    def __init__(self, **_kwargs) -> None:
        pass

    def fit_transform(self, features) -> np.ndarray:
        return np.asarray(features)[:, :2]


@pytest.fixture
def process(monkeypatch) -> ModuleType:
    """tools/process.py with a stand-in for umap (slow to import, and on Windows its
    DLL fails to load once numpy and pandas are loaded, as they are here)."""
    monkeypatch.setitem(sys.modules, 'umap', SimpleNamespace(UMAP=FakeUMAP))
    spec = importlib.util.spec_from_file_location('process_cli', TOOLS / 'process.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    Path('src/assets/data').mkdir(parents=True)
    return module


def cli_csv() -> str:
    """40 rows (t-SNE needs more than 30): a constant text column, missing numbers and dates."""
    rows = ['ID,shade,kind,price,sold_date,amount']
    for i in range(40):
        price = '' if i % 9 == 4 else f'{100 + i * 2.5:.2f}'
        date = '' if i % 10 == 7 else f'2024-{1 + i % 12:02d}-{1 + i % 27:02d}'
        rows.append(f'r{i},blue_ish,{"abc"[i % 3]},{price},{date},{50 + (i * 7) % 30}')
    Path('edge.csv').write_text('\n'.join(rows) + '\n', encoding='utf-8')
    return 'edge.csv'


def written(kind: str) -> dict | list:
    [path] = Path('src/assets/data').glob(f'edge.*.{kind}.json')
    return json.loads(path.read_text(encoding='utf-8'))


def test_the_cli_imports_a_csv_with_a_one_hot_column(process):
    process.process_csv_file(cli_csv())

    schema, rows, meta = written('schema'), written('feature'), written('meta')
    assert schema['label'] == {'1': 'shade_blue_ish', '2': 'kind', '3': 'price', '4': 'sold_date', '5': 'amount'}
    assert list(meta['features']) == list(schema['label'])
    assert {row['values']['1'] for row in rows} == {'1'}
    assert rows[4]['values']['3'] == '' and rows[4]['features']['1']['3'] == 0.0
    assert min(row['features']['1']['4'] for row in rows if row['values']['4']) == 0.0
    for kind in ('pca', 'tsne', 'umap'):
        assert [p['id'] for p in written(f'position.{kind}')] == [f'r{i}' for i in range(40)]


def test_the_cli_keeps_ids_as_written(process):
    rows = ['id,x,y'] + [f'{i:03d},{i},{(i * 7) % 11}' for i in range(40)]
    Path('edge.csv').write_text('\n'.join(rows) + '\n', encoding='utf-8')

    process.process_csv_file('edge.csv')

    expected = [f'{i:03d}' for i in range(40)]
    assert [row['id'] for row in written('feature')] == expected
    assert [p['id'] for p in written('position.pca')] == expected


def test_the_cli_lists_the_written_datasets(process):
    process.process_csv_file(cli_csv())

    process.discover_datasets()

    source = Path('src/default-dataset.ts').read_text(encoding='utf-8')
    collection = json.loads(source.split('DEFAULT_DATASETCOLLECTION: DatasetCollection = ', 1)[1])
    [dataset] = collection
    assert (dataset['dataset'], dataset['source']) == ('edge', 'local')
    assert set(dataset['items'][0]['algorithms']) == {'feature', 'meta', 'schema', 'position'}
    assert set(dataset['items'][0]['algorithms']['position']) == {'pca', 'tsne', 'umap'}
    assert 'images' not in dataset


def test_the_cli_marks_datasets_with_item_images(process):
    process.process_csv_file(cli_csv())
    images = Path('src/assets/thumbnails/edge')
    images.mkdir(parents=True)
    (images / 'r0.jpg').write_bytes(b'jpg')

    process.discover_datasets()

    source = Path('src/default-dataset.ts').read_text(encoding='utf-8')
    [dataset] = json.loads(source.split('DEFAULT_DATASETCOLLECTION: DatasetCollection = ', 1)[1])
    assert dataset['images'] is True


def test_the_cli_lists_bundled_datasets_in_a_fixed_order(process):
    # The first entry opens on start; it must not depend on the file system's order.
    for name in ['zeta', 'nutrients', 'alpha', 'wineqr']:
        Path(f'src/assets/data/{name}.01012026.feature.json').write_text('[]', encoding='utf-8')

    process.discover_datasets()

    assert [dataset['dataset'] for dataset in listed()] == ['wineqr', 'nutrients', 'alpha', 'zeta']


def listed() -> list[dict]:
    """The dataset collection discover_datasets wrote to src/default-dataset.ts."""
    source = Path('src/default-dataset.ts').read_text(encoding='utf-8')
    return json.loads(source.split('DEFAULT_DATASETCOLLECTION: DatasetCollection = ', 1)[1])


def dataset_files(*names: str) -> None:
    for name in names:
        Path(f'src/assets/data/{name}.json').write_text('[]', encoding='utf-8')


def test_the_other_datasets_follow_alphabetically_ignoring_case(process):
    dataset_files(*(f'{name}.01012026.feature' for name in ['Zeta', 'cars', 'alpha', 'Iris', 'wineqr']))

    process.discover_datasets()

    assert [dataset['dataset'] for dataset in listed()] == ['wineqr', 'alpha', 'cars', 'Iris', 'Zeta']


def test_the_dataset_order_is_read_when_the_list_is_written(process, monkeypatch):
    dataset_files('alpha.01012026.feature', 'wineqr.01012026.feature')
    monkeypatch.setattr(process, 'DATASET_ORDER', ['alpha'])

    process.discover_datasets()

    assert [dataset['dataset'] for dataset in listed()] == ['alpha', 'wineqr']


def test_the_projections_are_listed_umap_first_whatever_the_file_names(process):
    # The dashboard opens a dataset's first projection. Sorting the file names
    # (#100) put PCA first, so the bundled datasets opened with PCA, not UMAP.
    dataset_files(*(f'edge.01012026.position.{name}' for name in ['zeta', 'tsne', 'pca', 'epsg', 'umap']))

    process.discover_datasets()

    [dataset] = listed()
    assert list(dataset['items'][0]['algorithms']['position']) == ['umap', 'pca', 'tsne', 'epsg', 'zeta']


def test_the_items_are_listed_in_date_order(process):
    # ddmmyyyy sorted as text puts 02032026 before 15012026
    dataset_files(*(f'edge.{time}.feature' for time in ['20112026', '02032026', '15012026']))

    process.discover_datasets()

    [dataset] = listed()
    assert [item['time'] for item in dataset['items']] == ['15012026', '02032026', '20112026']


def ts_literal(source: str):
    """The value of the object literal in src/default-dataset.ts. The CLI writes JSON;
    Prettier (lint-staged) rewrites it with unquoted keys and single quotes."""
    body = source.split('DEFAULT_DATASETCOLLECTION: DatasetCollection = ', 1)[1].strip().rstrip(';')
    body = re.sub(r"'([^'\\]*)'", lambda m: json.dumps(m.group(1)), body)
    body = re.sub(r'([{,]\s*)([A-Za-z_]\w*)\s*:', r'\1"\2":', body)
    body = re.sub(r',(\s*[}\]])', r'\1', body)
    return json.loads(body)


def test_the_committed_dataset_list_is_up_to_date(process):
    """src/default-dataset.ts is what `python tools/process.py` writes for src/assets/data."""
    repo = TOOLS.parent
    committed = ts_literal((repo / 'src' / 'default-dataset.ts').read_text(encoding='utf-8'))

    expected = process.ordered_datasets(dc.collect_datasets(str(repo / 'src' / 'assets' / 'data'), 'local'))
    for entry in expected:
        if process.has_item_images(entry['dataset'], str(repo / 'src' / 'assets' / 'thumbnails')):
            entry['images'] = True

    # json.dumps compares the order too: the dashboard opens the first dataset, time and projection
    assert json.dumps(committed) == json.dumps(expected), 'run `python tools/process.py` to regenerate src/default-dataset.ts'
    assert list(committed[0]['items'][0]['algorithms']['position'])[0] == 'umap'


# --- Small and narrow CSV files ---------------------------------------------------------


def small_csv(rows: int, columns: str = 'x') -> str:
    names = columns.split(',')
    lines = [','.join(names)] + [','.join(str((i * (j + 3)) % 7) for j in range(len(names))) for i in range(rows)]
    Path('small.csv').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    return 'small.csv'


def small_files() -> list[str]:
    return sorted(path.name.split('.', 2)[2] for path in Path('src/assets/data').glob('small.*.json'))


@pytest.mark.parametrize('rows, expected', [
    (3, ['feature.json', 'meta.json', 'position.pca.json', 'schema.json']),  # too few for t-SNE and UMAP
    (8, ['feature.json', 'meta.json', 'position.pca.json', 'position.tsne.json', 'position.umap.json', 'schema.json']),
])
def test_a_small_csv_with_one_feature_gets_the_projections_it_can_have(process, rows, expected):
    process.process_csv_file(small_csv(rows))

    assert small_files() == expected
    [path] = Path('src/assets/data').glob('small.*.position.pca.json')
    positions = json.loads(path.read_text(encoding='utf-8'))
    assert len(positions) == rows and all(p['position']['y'] == 0.0 for p in positions)


def test_a_failed_import_leaves_no_dataset_files(process, monkeypatch):
    def failing(*_args):
        raise RuntimeError('t-SNE failed')
    monkeypatch.setattr(process, 'generate_tsne_positions', failing)

    with pytest.raises(RuntimeError, match='t-SNE failed'):
        process.process_csv_file(small_csv(10, 'x,y'))

    assert small_files() == []


@pytest.mark.parametrize('name, is_date', [
    ('sold_date', True), ('Date', True), ('time', True), ('Timestamp', True), ('dateOfBirth', True),
    ('start time', True), ('created-datetime', True),
    ('sentiment', False), ('candidate', False), ('update', False), ('validated', False), ('runtime', False),
])
def test_a_date_column_is_recognised_by_a_word_of_its_name(name, is_date):
    assert dc.is_date_name(name) is is_date


def test_a_text_column_named_like_update_stays_text():
    columns = dc.plan_features(with_id({'update': ['yes', 'no', 'yes']}), cardinality_threshold=1)

    assert [column.encoding for column in columns] == ['label']
