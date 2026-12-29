#include <origin.h>
// Origin C prototype. Compile only in Origin Code Builder with origin.h.
// Call ofc_check() for inspection. Both merge variants request new graphs.
// BEGIN GRID
#define OFC_COUNT 6
#define OFC_COLS 3
#define OFC_LEFT 14
#define OFC_TOP 6
#define OFC_GX 18
#define OFC_GY 16
#define OFC_W 42.0
#define OFC_H 32.0
static string ofc_input_name(int index)
{
    if (index == 0) return "Graph1";
    if (index == 1) return "Graph2";
    if (index == 2) return "Graph3";
    if (index == 3) return "Graph4";
    if (index == 4) return "Graph5";
    if (index == 5) return "Graph6";
    return "";
}
static string ofc_command()
{
    string cmd = "merge_graph option:=specified graphs:=";
    cmd += "\"Graph1\"";
    cmd += "+char(10)$+\"Graph2\"";
    cmd += "+char(10)$+\"Graph3\"";
    cmd += "+char(10)$+\"Graph4\"";
    cmd += "+char(10)$+\"Graph5\"";
    cmd += "+char(10)$+\"Graph6\"";
    cmd += " keep:=1 row:=2 col:=3 dir:=horz arrange:=1";
    cmd += " aspectratio:=0 groupgraph:=0 linkarrange:=0";
    cmd += " portrait:=landscape unit:=mm width:=180 height:=96";
    cmd += " spaceunit:=mm xgap:=18 ygap:=16";
    cmd += " leftmg:=14 rightmg:=4 topmg:=6 bottommg:=10";
    cmd += " scalemode:=fixed fixfactor:=1 ogp:=[<new>];";
    return cmd;
}
// END GRID

// Compare the sequence of supported plot types including layer boundaries.
// Geometry alone cannot identify missing plots. Data bindings still need review.
static bool ofc_collect(GraphLayer& gl, string name, string& plots)
{
    if (!gl || is_3D_graph(gl) || gl.GetCoordinateType() != FRAME_COOR_CART)
    {
        printf("REVIEW: %s needs a Cartesian 2D layer.\n", name);
        return false;
    }
    int count = 0;
    plots += "|";
    foreach (DataPlot dp in gl.DataPlots)
    {
        DataPlotStrings info;
        int plotId = dp.GetPlotType(&info);
        count++;
        printf("%s plot %d type %d\n", name, count, plotId);
        if (plotId < 200 || plotId > 203)
        {
            printf("REVIEW: %s plot %d outside allowed IDs 200-203.\n", name, count);
            return false;
        }
        string item;
        item.Format("%d,", plotId);
        plots += item;
    }
    if (count == 0)
    {
        printf("REVIEW: %s has no data plots.\n", name);
        return false;
    }
    return true;
}

static bool ofc_inputs(string& plots)
{
    plots = "";
    bool ok = true;
    for (int i = 0; i < OFC_COUNT; i++)
    {
        string name = ofc_input_name(i);
        GraphPage gp(name);
        if (!gp.IsValid())
        {
            printf("STOP: graph %s not found.\n", name);
            ok = false;
            continue;
        }
        if (strcmp(gp.GetName(), name) != 0 || gp.Layers.Count() != 1)
        {
            printf("STOP: %s needs an exact short name and one layer.\n", name);
            ok = false;
            continue;
        }
        GraphLayer gl = gp.Layers(0);
        if (!ofc_collect(gl, name, plots))
            ok = false;
    }
    return ok;
}

void ofc_check()
{
    string plots;
    if (ofc_inputs(plots))
    {
        out_str("Basic checks only. Review axes, links, labels and the following plan:");
        out_str(ofc_command());
    }
    else
        out_str("STOP: source checks failed. No merge requested.");
}

static bool ofc_near(double value, double target)
{
    return value >= target - 0.1 && value <= target + 0.1;
}

static bool ofc_readback(GraphPage& gp, string expected)
{
    printf("New graph: %s\n", gp.GetName());
    if (gp.Layers.Count() != OFC_COUNT)
    {
        out_str("REVIEW: unexpected number of layers.");
        return false;
    }
    bool ok = true;
    string actual = "";
    for (int i = 0; i < OFC_COUNT; i++)
    {
        GraphLayer gl = gp.Layers(i);
        string labelText;
        labelText.Format("Output layer %d", i + 1);
        if (!ofc_collect(gl, labelText, actual))
            return false;
        int mode = -1;
        double factor = 0;
        if (!gl || !gl.GetScaleElements(mode, factor) || mode != 1 || factor != 1)
        {
            printf("REVIEW: layer %d fixed factor 1 not verified.\n", i + 1);
            ok = false;
            continue;
        }
        double pos[TOTAL_POS];
        int unit = gl.GetPosition(pos);
        if (unit < 0 || (unit != M_INCH && !gl.UnitsConvert(M_INCH, pos, unit)))
        {
            printf("REVIEW: layer %d units unreadable.\n", i + 1);
            ok = false;
            continue;
        }
        double x = 25.4 * pos[LEFT_POS];
        double y = 25.4 * pos[TOP_POS];
        double w = 25.4 * pos[WIDTH_POS];
        double h = 25.4 * pos[HEIGHT_POS];
        int rowIndex = i / OFC_COLS;
        int colIndex = i % OFC_COLS;
        printf("Layer %d mm: left %.3f top %.3f width %.3f height %.3f\n", i + 1, x, y, w, h);
        if (!(w > 0 && h > 0) ||
            !ofc_near(x, OFC_LEFT + colIndex * (OFC_W + OFC_GX)) ||
            !ofc_near(y, OFC_TOP + rowIndex * (OFC_H + OFC_GY)) ||
            !ofc_near(w, OFC_W) || !ofc_near(h, OFC_H))
        {
            printf("REVIEW: layer %d geometry outside 0.1 mm.\n", i + 1);
            ok = false;
        }
    }
    if (strcmp(actual, expected) != 0)
    {
        out_str("REVIEW: output plot counts or types differ from the source sequence.");
        return false;
    }
    return ok;
}

// Optional experiment for Origin 2024b+ with single-line bottom/left ticks.
// Only touch layer-local properties on the unique, newly created graph.
static bool ofc_font_prop(GraphLayer& gl, string prop, int target, int stage)
{
    double value = 0;
    if (stage == 1)
    {
        string cmd;
        cmd.Format("%s=%d;", prop, target);
        if (!gl.LT_execute(cmd))
            return false;
    }
    if (!gl.LT_get_var(prop, &value) || !(value > 0))
        return false;
    return stage == 0 || (value >= target - 0.01 && value <= target + 0.01);
}

static bool ofc_fonts(GraphPage& gp, int tickPt, int titlePt, int legendPt, bool& skipped)
{
    int objects[OFC_COUNT];
    for (int stage = 0; stage < 3; stage++)
    {
        for (int i = 0; i < OFC_COUNT; i++)
        {
            GraphLayer gl = gp.Layers(i);
            if (!gl || !ofc_font_prop(gl, "layer.x.label.pt", tickPt, stage) ||
                !ofc_font_prop(gl, "layer.y.label.pt", tickPt, stage))
            {
                printf("REVIEW: layer %d tick size stage %d failed.\n", i+1, stage);
                return false;
            }
            GraphObject xb = gl.GraphObjects("XB");
            GraphObject yl = gl.GraphObjects("YL");
            GraphObject leg = gl.GraphObjects("Legend");
            int mask = (xb ? 1 : 0) + (yl ? 2 : 0) + (leg ? 4 : 0);
            if (stage == 0)
            {
                objects[i] = mask;
                if (mask != 7)
                {
                    skipped = true;
                    printf("REVIEW: layer %d missing named object(s), skipping those.\n", i+1);
                }
            }
            else if (objects[i] != mask)
            {
                printf("REVIEW: layer %d text objects changed during styling.\n", i+1);
                return false;
            }
            if ((xb && !ofc_font_prop(gl, "XB.fsize", titlePt, stage)) ||
                (yl && !ofc_font_prop(gl, "YL.fsize", titlePt, stage)) ||
                (leg && !ofc_font_prop(gl, "Legend.fsize", legendPt, stage)))
            {
                printf("REVIEW: layer %d text size stage %d failed.\n", i+1, stage);
                return false;
            }
        }
    }
    return true;
}

static void ofc_run(int tickPt, int titlePt, int legendPt)
{
    string before;
    if (!ofc_inputs(before))
    {
        out_str("STOP: source checks failed. No merge requested.");
        return;
    }
    string oldNames = "|";
    int oldCount = 0;
    foreach (GraphPage oldPage in Project.GraphPages)
    {
        oldCount++;
        oldNames += oldPage.GetName();
        oldNames += "|";
    }
    if (!LT_execute(ofc_command()))
    {
        out_str("REVIEW: merge failed. Check project for partial output.");
        return;
    }
    string createdName;
    int found = 0;
    int newCount = 0;
    foreach (GraphPage newPage in Project.GraphPages)
    {
        newCount++;
        string token = "|";
        token += newPage.GetName();
        token += "|";
        if (oldNames.Find(token) < 0)
        {
            found++;
            createdName = newPage.GetName();
        }
    }
    if (found != 1 || newCount != oldCount + 1)
    {
        out_str("REVIEW: expected one new graph and all previous names. No styling or cleanup.");
        return;
    }
    string after;
    if (!ofc_inputs(after) || strcmp(before, after) != 0)
    {
        out_str("REVIEW: source structure changed. No styling or cleanup.");
        return;
    }
    GraphPage created(createdName);
    if (!created.IsValid() || strcmp(created.GetName(), createdName) != 0 ||
        !ofc_readback(created, before))
    {
        out_str("REVIEW: cannot verify the output graph. No styling or cleanup.");
        return;
    }
    if (tickPt > 0)
    {
        bool skipped = false;
        if (!ofc_fonts(created, tickPt, titlePt, legendPt, skipped) ||
            !ofc_readback(created, before))
        {
            out_str("REVIEW: styling incomplete. Inspect the new page for partial changes.");
            return;
        }
        if (skipped)
        {
            out_str("REVIEW: some named objects were skipped. Inspect text, axes and bindings.");
            return;
        }
    }
    out_str("Frame, factor and plot-type checks passed. Verify data bindings, axes, fonts and clipping manually.");
}

void ofc_merge()
{
    ofc_run(0, 0, 0);
}

void ofc_merge_fonts(int tickPt, int titlePt, int legendPt)
{
    if (tickPt < 1 || tickPt > 100 || titlePt < 1 || titlePt > 100 ||
        legendPt < 1 || legendPt > 100)
    {
        out_str("STOP: specify three integer point sizes from 1 to 100.");
        return;
    }
    ofc_run(tickPt, titlePt, legendPt);
}
