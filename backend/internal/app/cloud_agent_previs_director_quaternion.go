package app

import "math"

// 与当前 Three 的 XYZ 欧拉、短弧 slerp 及万向锁分解保持一致，服务机位和对象两个通道。
func cloudAgentDirectorQuaternion(angles []float64) [4]float64 {
	c1, c2, c3 := math.Cos(angles[0]/2), math.Cos(angles[1]/2), math.Cos(angles[2]/2)
	s1, s2, s3 := math.Sin(angles[0]/2), math.Sin(angles[1]/2), math.Sin(angles[2]/2)
	return [4]float64{s1*c2*c3 + c1*s2*s3, c1*s2*c3 - s1*c2*s3, c1*c2*s3 + s1*s2*c3, c1*c2*c3 - s1*s2*s3}
}

func cloudAgentDirectorQuaternionProduct(a, b [4]float64) [4]float64 {
	return [4]float64{a[0]*b[3] + a[3]*b[0] + a[1]*b[2] - a[2]*b[1], a[1]*b[3] + a[3]*b[1] + a[2]*b[0] - a[0]*b[2], a[2]*b[3] + a[3]*b[2] + a[0]*b[1] - a[1]*b[0], a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2]}
}

func cloudAgentDirectorQuaternionEuler(q [4]float64) []float64 {
	x, y, z, w := q[0], q[1], q[2], q[3]
	m13 := 2 * (x*z + y*w)
	rotation := []float64{0, math.Asin(cloudAgentPrevisClamp(m13, -1, 1)), 0}
	if math.Abs(m13) < 0.9999999 {
		rotation[0] = math.Atan2(-2*(y*z-x*w), 1-2*(x*x+y*y))
		rotation[2] = math.Atan2(-2*(x*y-z*w), 1-2*(y*y+z*z))
	} else {
		rotation[0] = math.Atan2(2*(y*z+x*w), 1-2*(x*x+z*z))
	}
	return rotation
}

func cloudAgentDirectorSlerpXYZ(a, b []float64, progress float64) []float64 {
	qa, qb := cloudAgentDirectorQuaternion(a), cloudAgentDirectorQuaternion(b)
	dot := 0.0
	for i := range qa {
		dot += qa[i] * qb[i]
	}
	if dot < 0 {
		dot = -dot
		for i := range qb {
			qb[i] = -qb[i]
		}
	}
	s, t := 1-progress, progress
	if dot < 0.9995 {
		theta := math.Acos(dot)
		sin := math.Sin(theta)
		s, t = math.Sin(s*theta)/sin, math.Sin(t*theta)/sin
	}
	length := 0.0
	for i := range qa {
		qa[i] = qa[i]*s + qb[i]*t
		length += qa[i] * qa[i]
	}
	if dot >= 0.9995 {
		length = math.Sqrt(length)
		for i := range qa {
			qa[i] /= length
		}
	}
	return cloudAgentDirectorQuaternionEuler(qa)
}

func cloudAgentDirectorRotateVector(q [4]float64, v []float64) []float64 {
	cross := func(a, b []float64) []float64 {
		return []float64{a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]}
	}
	u := []float64{q[0], q[1], q[2]}
	uv := cross(u, v)
	uuv := cross(u, uv)
	return []float64{v[0] + 2*q[3]*uv[0] + 2*uuv[0], v[1] + 2*q[3]*uv[1] + 2*uuv[1], v[2] + 2*q[3]*uv[2] + 2*uuv[2]}
}
