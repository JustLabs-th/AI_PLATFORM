#pragma once

#include <vector>

namespace deepstream_runtime::domain
{

    struct Point
    {
        double x{0.0};
        double y{0.0};
    };

    bool point_in_polygon(
        const Point &point,
        const std::vector<Point> &polygon);

    double distance_to_polygon(
        const Point &point,
        const std::vector<Point> &polygon);

} // namespace deepstream_runtime::domain